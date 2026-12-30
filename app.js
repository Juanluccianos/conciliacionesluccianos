/* =============================================================================
 *  Conciliaciones bancarias — Lucciano's (frontend)
 *  Vanilla JS, sin build. La lectura de extractos y el cruce los hace motor.js en el navegador;
 *  el Worker conciliaciones-api guarda el resultado de cada semana y las decisiones de las personas.
 *  Rutas por hash: #/inicio, #/extractos, #/revisar, #/cuentas, #/cuenta/ID, #/cheques, #/cobranzas,
 *                  #/depositos, #/movimientos, #/proximos, #/archivo, #/resumen, #/cashflow, #/reglas, #/buscar, #/micuenta
 *  El archivo de tesorería vive en la app (libro.js arma el Excel con el formato de siempre).
 *  Misma base visual y de código que Monitoreo BPM / POES y Asientos (marco común de Herramientas).
 * ============================================================================= */
'use strict';

/* Entrada desde Herramientas: si en este navegador quedó la sesión de OTRA persona,
   se descarta y el portal consigue la de quien está usando la compu. */
(function controlarCuenta() {
  const m = location.hash.match(/^#portal(?:!(\d+))?(?:=.*)?$/);
  if (!m) return;
  try {
    const uid = m[1];
    const token = localStorage.getItem('conc_token') || '';
    const dueno = localStorage.getItem('herr_uid');
    if (token && uid && dueno !== uid) { localStorage.removeItem('conc_token'); localStorage.removeItem('herr_uid'); }
    if (uid) history.replaceState(null, '', location.pathname + location.search + location.hash.replace('!' + uid, ''));
  } catch (e) { /* sin storage */ }
})();
try { if (localStorage.getItem('herr_portal') === '0') document.head.insertAdjacentHTML('beforeend', '<style>[aria-label="Volver al portal"]{display:none!important}</style>'); } catch (e) { /* sin storage */ }

// ---------------------------------------------------------------------------
//  Estado y utilidades
// ---------------------------------------------------------------------------
// La dirección del servidor es fija: no se puede cambiar desde un link ni queda guardada en el navegador.
// Se borra la que pudo haber quedado de versiones anteriores.
try { localStorage.removeItem('conc_api'); } catch (e) { /* sin storage */ }
const API = String(window.CONC_API).replace(/\/$/, '');
const PORTAL = 'https://herramientas.luccianos.com.ar';
const ACCESO_API = 'https://acceso-api.lucciano-viaticos.workers.dev';
const ACCESO_APP = 'conciliaciones';

const S = { token: null, user: null, rol: null, instalar: null, semId: null, sem: null, tablero: null, cta: 'galicia', tab: {}, filtro: {}, q: '', subida: null, marco: null };
try { S.token = localStorage.getItem('conc_token'); S.semId = Number(localStorage.getItem('conc_sem') || 0) || null; } catch { /* sin storage */ }

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esAdmin = () => S.rol === 'admin';
const puedeConciliar = () => S.rol === 'admin' || S.rol === 'carga';
const esRecibos = () => S.rol === 'recibos';
const nf = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const m$ = (v, mon = 'ARS') => (Number(v) < 0 ? '−' : '') + (mon === 'USD' ? 'USD ' : '$ ') + nf.format(Math.abs(Number(v) || 0));
const m0 = (v, mon = 'ARS') => (Number(v) < 0 ? '−' : '') + (mon === 'USD' ? 'USD ' : '$ ') + new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(Number(v) || 0)));
const mM = (v) => (v < 0 ? '−' : '') + new Intl.NumberFormat('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(v || 0) / 1e6);
const ent = (n) => new Intl.NumberFormat('es-AR').format(n || 0);
const fF = (d) => { if (!d) return '—'; const p = String(d).slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d; };
const fC = (d) => { if (!d) return '—'; const p = String(d).slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : d; };
const fFH = (s) => { if (!s) return '—'; const d = new Date(String(s).replace(' ', 'T') + (/Z$/.test(s) ? '' : 'Z')); return isNaN(d) ? s : d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const cent = (n) => Math.round((Number(n) || 0) * 100);
const r2 = (n) => cent(n) / 100;
const hoyISO = () => { const d = new Date(Date.now() - 3 * 3600e3); return d.toISOString().slice(0, 10); };
const nAr = (v) => (v === null || v === undefined || v === '' || !Number(v)) ? '' : String(r2(v)).replace('.', ',');
const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'ver' + (error ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = ''; }, error ? 6000 : 3000);
}

/* Redibujo suave: cuando llegan datos nuevos de fondo, la pantalla se actualiza sin saltos (sin animaciones,
   en el mismo lugar del scroll). Si la persona está escribiendo o tiene una ventana abierta, espera a que termine. */
let redibujoPendiente = null;
function ocupadoParaRedibujar() {
  if (document.getElementById('cal-pop')) return true; // calendario abierto
  const a = document.activeElement;
  if (a && a.matches && a.matches('input, textarea, select, [contenteditable="true"]')) return true;
  return [...document.querySelectorAll('dialog[open], .modal-bg:not(.hidden), .modal.abierto, .hoja.abierta, .overlay.abierto, [aria-modal="true"]')]
    .some(e => !e.closest('[hidden]') && e.getClientRects().length > 0);
}
function redibujoSuave(dibujar) {
  clearTimeout(redibujoPendiente);
  if (ocupadoParaRedibujar()) { redibujoPendiente = setTimeout(() => redibujoSuave(dibujar), 2500); return; }
  if (!document.getElementById('estilo-redibujo')) document.head.insertAdjacentHTML('beforeend', '<style id="estilo-redibujo">.redibujo-suave *, .redibujo-suave *::before, .redibujo-suave *::after { animation: none !important; transition: none !important; }</style>');
  const y = window.scrollY, raiz = document.documentElement;
  const scrolls = [...document.querySelectorAll('main, .main, .contenido, .tabla-wrap')].map(e => [e, e.scrollTop]);
  raiz.classList.add('redibujo-suave');
  Promise.resolve().then(dibujar).catch(() => null).then(() => new Promise(r => setTimeout(r, 60))).then(() => {
    window.scrollTo(0, y);
    scrolls.forEach(([e, t]) => { if (e.isConnected) e.scrollTop = t; });
    requestAnimationFrame(() => requestAnimationFrame(() => raiz.classList.remove('redibujo-suave')));
  });
}

/* ---- Pantallas rápidas: todas las pantallas abren al instante con lo último guardado (por persona) y se
   actualizan de fondo. Después de cualquier cambio se borra lo guardado. ---- */
const RAPIDAS = /^\/api\/(yo|personas|tablero|semana\/\d+|libro|caja-fuerte\?desde=[\d-]+&hasta=[\d-]+)$/;
const RAPIDA_FRESCA_MS = 15000;
const rapidaEnCurso = new Set();
let rapidaRedibujo = null;
function rapidaClave(path) { let u = ''; try { u = localStorage.getItem('herr_uid') || ''; } catch (e) { /* sin storage */ } return 'rapida:' + u + '.' + String(S.token || '').slice(-6) + ':' + path; }
function rapidaGuardar(k, d) {
  try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), data: d })); }
  catch (e) { // sin lugar: se borran las semanas guardadas que no son esta y se reintenta
    try { Object.keys(localStorage).filter(x => x.startsWith(rapidaClave('/api/semana/')) && x !== k).forEach(x => localStorage.removeItem(x)); localStorage.setItem(k, JSON.stringify({ at: Date.now(), data: d })); } catch (e2) { /* se ignora */ }
  }
}
function rapidaBorrar() { try { const pre = rapidaClave(''); Object.keys(localStorage).filter(k => k.startsWith(pre) && !k.includes('/api/semana/')).forEach(k => localStorage.removeItem(k)); } catch (e) { /* sin storage */ } }
async function api(path, opts = {}) {
  const metodo = String(opts.method || 'GET').toUpperCase();
  if (metodo !== 'GET') { const r = await apiRed(path, opts); rapidaBorrar(); return r; }
  if (opts.red || !RAPIDAS.test(path)) return apiRed(path, opts);
  const k = rapidaClave(path);
  let c = null;
  try { c = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { c = null; }
  if (c && (!c.data || !Object.keys(c.data).length)) c = null;
  if (c && Date.now() - c.at < RAPIDA_FRESCA_MS) return c.data;
  if (!c) { const d = await apiRed(path, opts); rapidaGuardar(k, d); return d; }
  if (!rapidaEnCurso.has(k)) {
    rapidaEnCurso.add(k);
    const hash = location.hash;
    apiRed(path, opts).then(d => {
      const cambio = JSON.stringify(d) !== JSON.stringify(c.data);
      rapidaGuardar(k, d);
      if (cambio && opts.alCambiar) opts.alCambiar(d);
      if (cambio && location.hash === hash) { clearTimeout(rapidaRedibujo); rapidaRedibujo = setTimeout(() => redibujoSuave(() => { if (typeof router === 'function') return router(); }), 150); }
    }).catch(() => { /* sin conexión: queda lo guardado */ }).finally(() => rapidaEnCurso.delete(k));
  }
  return c.data;
}
async function apiRed(path, { method = 'GET', body } = {}) {
  let res, data;
  for (let intento = 0; ; intento++) {
    try {
      res = await fetch(API + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (method === 'GET' && [502, 503, 504].includes(res.status) && intento < 2) throw new TypeError('HTTP ' + res.status);
      // una respuesta cortada por la mitad no es un dato: se pide de nuevo (nunca se guarda vacía)
      data = await res.json().catch(() => { if (res.ok) throw new TypeError('Respuesta incompleta'); return {}; });
      break;
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      if (method !== 'GET' || intento >= 2) throw new Error(method === 'GET' ? 'No hay conexión con el servidor. Probá de nuevo en unos segundos.' : 'Se cortó la conexión y no sé si se guardó. Probá de nuevo: si ya se había guardado, no se duplica.');
      await new Promise(r => setTimeout(r, 700 * (intento + 1)));
    }
  }
  if (res.status === 401 && S.token) { salir(); throw new Error('La sesión se cerró. Volvé a entrar desde el portal.'); }
  if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
  return data;
}

// ---------------------------------------------------------------------------
//  Personas: nombre y apellido (como está en el portal) en vez del mail
// ---------------------------------------------------------------------------
const PERSONAS_K = 'personas_v1:' + location.host;
let PERSONAS = (() => { try { return JSON.parse(localStorage.getItem(PERSONAS_K) || '{}') || {}; } catch (e) { return {}; } })();
function persona(x) {
  const s = String(x ?? '').trim();
  if (!s) return '';
  if (!s.includes('@')) return s === 'sistema' ? 'Sistema' : s;
  const e = s.toLowerCase();
  if (PERSONAS[e]) return PERSONAS[e];
  if (S.user && String(S.user.email || '').toLowerCase() === e && S.user.nombre && !String(S.user.nombre).includes('@')) return S.user.nombre;
  return e.split('@')[0];
}
function cargarPersonas(alCambiar) {
  return apiRed('/api/personas').then(r => {
    const nuevo = (r && r.personas) || {};
    const cambio = JSON.stringify(nuevo) !== JSON.stringify(PERSONAS);
    PERSONAS = nuevo;
    try { localStorage.setItem(PERSONAS_K, JSON.stringify(nuevo)); } catch (e) { /* sin lugar */ }
    if (cambio && alCambiar) alCambiar();
  }).catch(() => null);
}

function modal(html, { ancho = false, alMontar, foco = true } = {}) {
  const m = $('#modal');
  $('.modal-box', m).classList.toggle('ancho', ancho);
  $('.modal-cuerpo', m).innerHTML = html;
  m.hidden = false;
  document.body.classList.add('con-modal');
  const cerrar = () => { m.hidden = true; $('.modal-cuerpo', m).innerHTML = ''; document.body.classList.remove('con-modal'); };
  $('.modal-cerrar', m).onclick = cerrar;
  let empezoAfuera = false;
  m.onmousedown = (e) => { empezoAfuera = e.target === m; };
  m.onclick = (e) => { if (e.target === m && empezoAfuera) cerrar(); };
  if (alMontar) alMontar($('.modal-cuerpo', m), cerrar);
  const primero = foco && matchMedia('(hover: hover)').matches ? $('input:not([type=checkbox]):not([disabled]), textarea:not([disabled])', m) : null;
  if (primero) setTimeout(() => primero.focus(), 30);
  return cerrar;
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('#modal').hidden) return;
  const a = document.activeElement;
  if (a && a.matches && a.matches('input[type=search], .campo-buscar input') && a.value) { a.value = ''; return; }
  $('.modal-cerrar').click();
});
function confirmar(texto, { boton = 'Sí, seguir', peligro = false } = {}) {
  return new Promise((resolve) => {
    let hecho = false;
    modal(`<h2 style="margin-bottom:6px">¿Confirmás?</h2><p class="muted" style="white-space:pre-line;margin:0 0 18px">${esc(texto)}</p>
      <div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn ${peligro ? 'btn-rojo' : 'btn-acento'}" data-si>${esc(boton)}</button></div>`, {
      foco: false,
      alMontar: (el, cerrar) => {
        const fin = (v) => { if (hecho) return; hecho = true; cerrar(); resolve(v); };
        $('[data-si]', el).onclick = () => fin(true);
        $('[data-no]', el).onclick = () => fin(false);
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!hecho) { hecho = true; resolve(false); } } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

// ---------------------------------------------------------------------------
//  Íconos (trazo 2px, mismo set que las otras herramientas)
// ---------------------------------------------------------------------------
const svgI = (p) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICO = {
  home: svgI('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  upload: svgI('<path d="M12 15V3M8 7l4-4 4 4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>'),
  alert: svgI('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  bank: svgI('<path d="M3 10h18M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18M12 3l9 5H3z"/>'),
  cheque: svgI('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 14h6M15 10h3M6 10h4"/>'),
  swap: svgI('<path d="M7 7h13l-4-4M17 17H4l4 4"/>'),
  copy: svgI('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
  chart: svgI('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-6"/>'),
  gear: svgI('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  search: svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  refresh: svgI('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
  check: svgI('<path d="M20 6 9 17l-5-5"/>'),
  arrow: svgI('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  x: svgI('<path d="M6 6l12 12M18 6 6 18"/>'),
  plus: svgI('<path d="M12 5v14M5 12h14"/>'),
  trash: svgI('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>'),
  sun: svgI('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: svgI('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  grid: svgI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  cal: svgI('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
  chev: svgI('<path d="m6 9 6 6 6-6"/>'),
  link: svgI('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  doc: svgI('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>'),
  phone: svgI('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>'),
  lock: svgI('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: svgI('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'),
};
const iniciales = (s) => String(s || '?').split(/\s+/).filter(w => w.length > 1).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

// Tema claro/oscuro (lo inicializa index.html antes de pintar)
function temaActual() { const t = document.documentElement.dataset.theme; return t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }
function alternarTema() {
  const nuevo = temaActual() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nuevo;
  try { localStorage.setItem('conc_tema', nuevo); } catch { /* sin storage */ }
  const b = $('#b-tema'); if (b) b.innerHTML = nuevo === 'dark' ? ICO.sun : ICO.moon;
}

// ---- App instalable (celular) ----
const esStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.instalar = e; $$('[data-instalar]').forEach(x => pintarInstalar(x)); });
window.addEventListener('appinstalled', () => { S.instalar = null; toast('Listo: la app quedó en tu pantalla de inicio'); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => null));
}
function pintarInstalar(el) {
  if (esStandalone()) { el.innerHTML = `<p class="con-ico">${ICO.check}Ya la estás usando como app instalada.</p>`; return; }
  if (S.instalar) {
    el.innerHTML = `<p class="muted">Queda con el logo de Lucciano's en tu pantalla de inicio y abre directo, sin el navegador.</p><button class="btn btn-acento" data-btn-instalar>${ICO.phone}Instalar la app</button>`;
    $('[data-btn-instalar]', el).onclick = async () => { const p = S.instalar; S.instalar = null; p.prompt(); await p.userChoice.catch(() => null); pintarInstalar(el); };
    return;
  }
  el.innerHTML = esIOS()
    ? `<p class="muted">En el iPhone, abrí la app en <b>Safari</b>, tocá el botón <b>Compartir</b> y elegí <b>“Agregar a inicio”</b>.</p>`
    : `<p class="muted">Abrí la app en <b>Chrome</b> desde el celular, tocá el menú <b>⋮</b> y elegí <b>“Instalar app”</b> o <b>“Agregar a la pantalla principal”</b>.</p>`;
}

// ---------------------------------------------------------------------------
//  Sesión (login único del portal)
// ---------------------------------------------------------------------------
function guardarToken(t) { S.token = t; try { t ? localStorage.setItem('conc_token', t) : localStorage.removeItem('conc_token'); } catch { /* sin storage */ } }
function salir() { guardarToken(null); S.user = null; vistaLogin(); }
async function canjearAcceso() {
  const mPortal = location.hash.match(/^#portal(?:=(.+))?$/);
  if (mPortal) {
    const destino = mPortal[1] ? decodeURIComponent(mPortal[1]) : '';
    history.replaceState(null, '', location.pathname + location.search + destino);
    if (!S.token) { location.replace(PORTAL + '/#ir=' + ACCESO_APP); return 'redirigiendo'; }
    return;
  }
  const m = location.hash.match(/^#acceso=([\w-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const res = await fetch(ACCESO_API + '/canjear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: m[1], app: ACCESO_APP }) });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || 'No se pudo ingresar.');
    guardarToken(r.token);
    try { localStorage.setItem('herr_uid', String(r.usuario?.id || '')); localStorage.setItem('herr_portal', r.ve_portal === false ? '0' : '1'); } catch (e2) { /* sin storage */ }
  } catch (e) {
    setTimeout(() => toast(e.message.includes('fetch') ? 'No se pudo conectar para ingresar. Volvé a entrar desde el portal.' : e.message, true), 400);
  }
}
function vistaLogin() {
  $('#app').innerHTML = `<div class="login">
    <div class="login-arte"><img src="logo-negro.png" alt="Lucciano's"><p class="login-sub">Conciliaciones bancarias</p>
      <div class="login-txt"><h2>La conciliación semanal de los bancos, en minutos.</h2><p>Se suben los extractos tal como salen del banco y la app los cruza con el archivo de tesorería. Solo queda revisar lo que no cierra.</p></div>
      <div class="pasos"><span>${ICO.upload}Se suben</span><span>${ICO.swap}Se cruzan</span><span>${ICO.check}Se confirman</span></div></div>
    <div class="login-form"><div class="caja">
      <h1>Ingresar</h1>
      <p>Entrá desde el portal de Herramientas, con tu usuario de Lucciano's.</p>
      <a class="btn btn-acento btn-grande" href="${PORTAL}/#ir=${ACCESO_APP}" style="text-decoration:none;justify-content:center">Ir al portal ${ICO.arrow}</a>
    </div></div></div>`;
}

// ---------------------------------------------------------------------------
//  Semana elegida: datos + decisiones (lo que la persona confirmó o completó)
// ---------------------------------------------------------------------------
const CUENTAS = window.Motor.CUENTAS;
const nombreCta = (id) => (CUENTAS.find(c => c.id === id) || {}).nombre || id;
const monedaCta = (id) => (CUENTAS.find(c => c.id === id) || {}).moneda || 'ARS';
const G = () => (S.sem && S.sem.partes && S.sem.partes.general) || null;
// Una semana conciliada con reglas anteriores se repasa sola con las de hoy (sin volver a subir los archivos)
const repasadas = new WeakMap();
function alDia(id, c) {
  const g = S.sem.partes.general || {};
  if (g.motor === window.Motor.VERSION || c.sinExtracto || !c.revisar || S.sem.semana.libro_version) return c;
  if (repasadas.has(c)) return repasadas.get(c);
  const hasta = S.sem.semana.hasta, ult = c.hasta || (c.rango && c.rango[1]), corta = !!(ult && ult < hasta && ult >= S.sem.semana.desde && (g.avisos || []).some(a => a.startsWith(CUENTAS.find(x => x.id === id).nombre + ':')));
  const fin = c.hasta || (corta ? ult : hasta), r = window.Motor.repasar(id, c.revisar, { desde: c.desde || S.sem.semana.desde, fin, fijo: (x) => !!S.sem.decisiones[x] }), k = c.control || {};
  const n = { ...c, revisar: r.revisar, ...(fin < hasta ? { hasta: fin } : {}), control: { ...k, filasSemana: r2((k.filasSemana || 0) - r.fuera), filasDesdeMarca: k.filasDesdeMarca == null ? k.filasDesdeMarca : r2(k.filasDesdeMarca - r.fuera) } };
  repasadas.set(c, n); return n;
}
const ctaDatos = (id) => { const c = S.sem && S.sem.partes && S.sem.partes['cta:' + id]; return c ? alDia(id, c) : null; };
const decMano = (item) => (S.sem && S.sem.decisiones && S.sem.decisiones[item]) || null;
// Lo que resolvió una persona y, si no hay nada, lo que la app carga sola
const dec = (item) => decMano(item) || (/^(dep|cf|rec):/.test(item) ? null : cargaSola().get(item) || null);
let solaMemo = null;
const limpiarSola = () => { solaMemo = null; };
function cargaSola() {
  if (solaMemo && solaMemo.sem === S.sem && solaMemo.cf === cfDatos()) return solaMemo.m;
  const m = new Map(); solaMemo = { sem: S.sem, cf: cfDatos(), m };
  if (!S.sem) return m;
  for (const c of CUENTAS) for (const it of itemsRevisar(c.id)) { const d = resolverSola({ ...it, cta: c.id }); if (d) m.set(it.id, d); }
  return m;
}
const LIMITE_EGRESO = 100000;
// Todo movimiento del banco pasa solo al archivo, como cuando se copia el extracto. Quedan para revisar los egresos que
// no se reconocen, los haberes sin su renglón, las cuotas con otro importe, el comex y los renglones sin movimiento.
function resolverSola(it) {
  const ok = (datos, x = {}) => ({ datos, sola: true, ...x }), b = it.banco[0], d = ctaDatos(it.cta) || {};
  if (it.tipo === 'cheque') return b && b.f > hastaCta(it.cta) ? ok({ accion: 'visto' }) : null;
  if (it.tipo === 'sin_banco') { const fin = d.hasta || (d.rango && d.rango[1]); return fin && it.archivo[0].f > fin ? ok({ accion: 'visto' }) : null; }
  if (it.tipo === 'cuota') return it.centavos ? ok({ accion: 'ok' }) : null;
  if (it.tipo === 'suma') return it.banco.length > 1 && Math.abs(it.dif) < 0.01 && new Set(it.banco.map(x => x.c)).size === 1 ? ok({ accion: 'ok' }) : null;
  if (it.tipo !== 'sin_renglon' || !b) return null;
  const p = propuesta(it), C = normal(b.c);
  if (b.i < 0 && !p.seguro && (window.Motor.ES_HABERES(b.c) || (!p.det && Math.abs(b.i) >= LIMITE_EGRESO))) return null;
  const cuit = window.Motor.cuitDe(b.c + ' ' + (b.d || ''));
  const det = p.det || (b.i > 0 && /^(credin|transf|- ref|\d+ - numero de op)/.test(C) ? `Transferencia recibida${cuit ? ' - CUIT ' + cuit : ''}` : '') || (b.i > 0 && RE_DEP_BANCO.test(b.c) ? 'Deposito en efectivo - Ver Local' : String(b.c).replace(/\s+/g, ' ').trim().slice(0, 80));
  return ok({ accion: 'renglon', det, tipo: p.tipo || '', nota: '' }, { duda: !p.seguro, clasificar: window.Motor.faltaClasificar(b, p), por: p.por, ops: p.ops });
}
const etiquetaSemana = (s) => `${fC(s.desde)} al ${fC(s.hasta)}`;

async function cargarTablero() {
  const t = await api('/api/tablero', { alCambiar: (d) => { S.tablero = d; } });
  S.tablero = t;
  if (!S.semId || !t.semanas.some(s => s.id === S.semId)) S.semId = t.semanas[0]?.id || null;
  return t;
}
async function cargarSemana(id = S.semId) {
  if (!id) { S.sem = null; return null; }
  if (S.sem && S.sem.semana && S.sem.semana.id === id && S.sem._local) return S.sem;
  const d = await api('/api/semana/' + id, { alCambiar: (n) => { if (S.semId === id) S.sem = n; } });
  if (S.semId === id) S.sem = d;
  return d;
}
function elegirSemana(id) {
  S.semId = id; S.sem = null;
  try { localStorage.setItem('conc_sem', String(id)); } catch { /* sin storage */ }
  router();
}

// Guardar una decisión: se ve al instante y se guarda por detrás
async function decidir(item, datos, msg, sinRedibujar) {
  if (!S.sem) return;
  if (S.sem.semana.libro_version && !String(item).startsWith('rec:')) { toast('Esta semana ya pasó al archivo de tesorería: no se puede cambiar. Para corregir, cargá el movimiento.', true); return; }
  limpiarSola();
  const antes = S.sem.decisiones[item];
  if (datos === null) delete S.sem.decisiones[item];
  else S.sem.decisiones[item] = { datos, por: S.user.email, at: new Date().toISOString() };
  guardarSemanaLocal();
  if (msg) toast(msg);
  if (sinRedibujar) pintarContadores(); else redibujar();
  try { await api(`/api/semana/${S.sem.semana.id}/decision`, { method: 'POST', body: { item, datos } }); }
  catch (e) {
    if (antes) S.sem.decisiones[item] = antes; else delete S.sem.decisiones[item];
    guardarSemanaLocal(); redibujar();
    toast('No se guardó: ' + e.message, true);
  }
}
function guardarSemanaLocal() { if (S.sem && S.sem.semana) rapidaGuardar(rapidaClave('/api/semana/' + S.sem.semana.id), S.sem); }
function redibujar() { const r = RUTAS.find(x => x.re.test(location.hash)); if (r) { const m = location.hash.match(r.re) || []; Promise.resolve(r.v($('#vista'), ...m.slice(1))).then(pintarContadores); } }

// ---------------------------------------------------------------------------
//  Cálculos sobre la semana (con las decisiones aplicadas)
// ---------------------------------------------------------------------------
const TIPO_TXT = { suma: 'Suma de movimientos', comex: 'Comercio exterior', cuota: 'Cuota de préstamo', sin_renglon: 'Sin renglón', sin_banco: 'Sin movimiento', cheque: 'Cheque' };
function itemsRevisar(id) { const c = ctaDatos(id); return c ? c.revisar || [] : []; }
const resuelto = (it) => !!dec(it.id);
function pendientesDe(id) { return itemsRevisar(id).filter(it => !resuelto(it)); }
function todosRevisar() { return CUENTAS.flatMap(c => itemsRevisar(c.id).map(it => ({ ...it, cta: c.id }))); }
function movsPend(it) { return Math.max(1, it.banco.length || it.archivo.length); }
function ajustesCuenta(id) {
  // lo que las decisiones suman al archivo: renglones nuevos, aperturas de comex y cuotas corregidas
  const nuevos = [], terminos = [], cambios = [];
  for (const it of itemsRevisar(id)) {
    const d = dec(it.id); if (!d || !d.datos) continue;
    const x = d.datos;
    if (x.accion === 'renglon') nuevos.push({ f: it.banco[0].f, tipo: x.tipo || '', det: x.det, imp: it.banco[0].i, nota: x.nota || '' });
    if (x.accion === 'abrir' && Array.isArray(x.partes)) for (const p of x.partes) terminos.push({ cat: p.cat, imp: p.imp, mes: (it.banco[0] || {}).f?.slice(0, 7) });
    if (it.tipo === 'cuota' && x.accion === 'ok') cambios.push({ r: it.archivo[0].r, f: it.archivo[0].f, det: it.archivo[0].det, antes: it.archivo[0].i, ahora: it.banco[0].i });
  }
  return { nuevos, terminos, cambios };
}
const hastaCta = (id) => ctaDatos(id)?.hasta || S.sem.semana.hasta;
function controlSaldo(id) {
  const c = ctaDatos(id); if (!c || c.sinExtracto) return null;
  const k = c.control || {};
  const pend = k.chequesPend || 0;
  const esperado = r2((k.saldoFin || 0) - pend);
  if (k.modo === 'cerrado') return { archivo: k.marcador?.saldo, esperado, dif: r2((k.marcador?.saldo || 0) - esperado), pend, banco: k.saldoFin, modo: 'cerrado' };
  const aj = ajustesCuenta(id);
  const extra = aj.nuevos.reduce((a, x) => a + x.imp, 0) + aj.terminos.reduce((a, x) => a + x.imp, 0) + aj.cambios.reduce((a, x) => a + (x.ahora - x.antes), 0);
  let base = null, inicial = null, origen = '';
  let filas = k.filasSemana;
  if (k.marcador && k.marcador.f === k.marcadorEsperado) { base = k.marcador.saldo; inicial = r2(base - (k.saldoIni || 0)); origen = `“Saldo ok” del ${fC(k.marcador.f)} + la semana`; if (k.filasDesdeMarca !== null && k.filasDesdeMarca !== undefined) filas = k.filasDesdeMarca; }
  else if (k.baseBloque !== null && k.baseBloque !== undefined) { base = k.baseBloque; inicial = r2(k.saldoBancoBloque - (k.saldoIni || 0)); origen = 'Saldo banco del pie − cheques + la semana'; }
  else if (k.marcador && !c.movs && !k.nFilasSemana && (!k.ultMov || k.ultMov <= k.marcador.f)) { base = k.marcador.saldo; inicial = r2(base - (k.saldoIni || 0)); origen = `“Saldo ok” del ${fC(k.marcador.f)} (sin movimientos)`; }
  if (base === null) return { archivo: null, esperado, dif: null, pend, banco: k.saldoFin, modo: 'sinmarcador', falta: k.marcadorEsperado };
  const archivo = r2(base + filas + k.grupos + extra);
  return { archivo, esperado, dif: r2(archivo - esperado), pend, banco: k.saldoFin, modo: 'abierto', inicial, origen };
}
function estadoCta(id) {
  const c = ctaDatos(id);
  if (!c) return 'falta';
  if (c.sinExtracto) return c.filasSemana ? 'falta' : 'sinext';
  if (pendientesDe(id).length) return 'revisar';
  const k = controlSaldo(id);
  if (k && k.dif !== null && Math.abs(k.dif) >= 0.01) return 'dif';
  if (!c.movs) return 'sinmov';
  return 'ok';
}
const BADGE = { ok: '<span class="badge b-ok">Conciliada</span>', revisar: '<span class="badge b-warn">Para revisar</span>', dif: '<span class="badge b-error_shares">Diferencia de saldo</span>', falta: '<span class="badge b-aviso">Falta el extracto</span>', sinmov: '<span class="badge b-ok">Sin movimientos</span>', sinext: '<span class="badge b-aviso">Sin extracto ni movimientos</span>' };
const sinClasificar = () => { let n = 0; for (const [id, d] of cargaSola()) if (d.clasificar && !decMano(id)) n++; return n; };
const totRevisar = () => CUENTAS.reduce((a, c) => a + pendientesDe(c.id).length, 0) + sinClasificar();
const sinRecibo = () => (G()?.cobranzas || []).filter(x => !x.recibo && !dec('rec:' + x.id));

// ---------------------------------------------------------------------------
//  Marco (barra lateral + barra superior + menú inferior) y router
// ---------------------------------------------------------------------------
const RUTAS = [
  { re: /^#\/inicio$/, v: vInicio, nav: 'inicio', miga: 'Trabajo / <b>Inicio</b>' },
  { re: /^#\/extractos$/, v: vExtractos, nav: 'extractos', miga: 'Trabajo / <b>Extractos de la semana</b>', conciliar: true },
  { re: /^#\/revisar$/, v: vRevisar, nav: 'revisar', miga: 'Trabajo / <b>Para revisar</b>' },
  { re: /^#\/cuentas$/, v: vCuentas, nav: 'cuentas', miga: 'Trabajo / <b>Cuentas</b>' },
  { re: /^#\/cuenta\/([a-z_]+)$/, v: vCuenta, nav: 'cuentas', miga: 'Trabajo / Cuentas / <b>Cuenta</b>' },
  { re: /^#\/cheques$/, v: vCheques, nav: 'cheques', miga: 'Tesorería / <b>Cheques</b>' },
  { re: /^#\/cobranzas$/, v: vCobranzas, nav: 'cobranzas', miga: 'Tesorería / <b>Cobranzas y pagos</b>', recibos: true },
  { re: /^#\/depositos$/, v: vDepositos, nav: 'depositos', miga: 'Tesorería / <b>Depósitos en efectivo</b>' },
  { re: /^#\/movimientos$/, v: vMovimientos, nav: 'movimientos', miga: 'Tesorería / <b>Movimientos</b>' },
  { re: /^#\/proximos$/, v: vProximos, nav: 'proximos', miga: 'Tesorería / <b>Próximos días</b>' },
  { re: /^#\/resumen$/, v: vResumen, nav: 'resumen', miga: 'Tesorería / <b>Resumen para el mail</b>' },
  { re: /^#\/archivo$/, v: vArchivo, nav: 'archivo', miga: 'Tesorería / <b>Archivo de tesorería</b>' },
  { re: /^#\/cashflow$/, v: vCashflow, nav: 'cashflow', miga: 'Tesorería / <b>Cashflow</b>' },
  { re: /^#\/reglas$/, v: vReglas, nav: 'reglas', miga: 'Configuración / <b>Reglas por banco</b>' },
  { re: /^#\/buscar$/, v: vBuscar, nav: '', miga: '<b>Búsqueda</b>' },
  { re: /^#\/micuenta$/, v: vMiCuenta, nav: '', miga: '<b>Mi cuenta</b>', recibos: true },
];
const rutaInicial = () => esRecibos() ? '#/cobranzas' : '#/inicio';
const nombreRol = () => ({ admin: 'Administrador', carga: 'Conciliación', recibos: 'Recibos', consulta: 'Consulta' })[S.rol] || S.rol;
function selectorSemana() {
  const ss = (S.tablero && S.tablero.semanas) || [];
  const act = ss.find(s => s.id === S.semId);
  return `<div class="soc-sel" id="sem-sel"><button type="button" class="soc-btn" aria-haspopup="listbox" aria-expanded="false" title="Semana que se está viendo">
      <span class="soc-ic">${ICO.cal}</span><span class="soc-nom">${act ? 'Semana ' + etiquetaSemana(act) : (S.sem ? 'Semana ' + etiquetaSemana(S.sem.semana) : 'Sin semanas')}</span><span class="soc-ch">${ICO.chev}</span></button>
    <div class="soc-pan" role="listbox" hidden><div class="soc-g">Semanas</div>${ss.map(s => `<button type="button" class="soc-op ${s.id === S.semId ? 'sel' : ''}" role="option" aria-selected="${s.id === S.semId}" data-sem="${s.id}">
        <span class="soc-av">${s.estado === 'cerrada' ? ICO.lock : ICO.cal}</span><span class="soc-t">Del ${fF(s.desde)} al ${fF(s.hasta)}<small>${s.estado === 'cerrada' ? 'Cerrada' : 'Abierta'} · ${esc(persona(s.actualizado_por))}</small></span><span class="soc-ok">${ICO.check}</span></button>`).join('')}
      ${!ss.length ? '<p class="soc-nota">Todavía no hay semanas cargadas.</p>' : ''}</div></div>`;
}
function conectarSelector() {
  const w = $('#sem-sel'); if (!w) return;
  const btn = $('.soc-btn', w), pan = $('.soc-pan', w);
  const cerrar = () => { pan.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', fuera, true); document.removeEventListener('keydown', tecla, true); };
  const fuera = (e) => { if (!w.contains(e.target)) cerrar(); };
  const tecla = (e) => { if (e.key === 'Escape') { cerrar(); btn.focus(); } };
  btn.onclick = () => {
    if (!pan.hidden) return cerrar();
    pan.hidden = false; btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', fuera, true); document.addEventListener('keydown', tecla, true);
  };
  $$('.soc-op', pan).forEach(o => o.onclick = () => { cerrar(); const id = Number(o.dataset.sem); if (id !== S.semId) elegirSemana(id); });
}
function shell(r) {
  const a = r.nav;
  const it = (k, ic, t, cnt = '') => `<a href="#/${k}" class="${k === a ? 'activo' : ''}" ${k === a ? 'aria-current="page"' : ''}>${ICO[ic]}<span>${t}</span>${cnt}</a>`;
  const menu = esRecibos()
    ? `<div class="grp-t">Tesorería</div>${it('cobranzas', 'swap', 'Recibos por hacer', '<span class="cnt hot" data-cnt="recibos"></span>')}`
    : `<div class="grp-t">Trabajo</div>
        ${it('inicio', 'home', 'Inicio')}
        ${puedeConciliar() ? it('extractos', 'upload', 'Extractos de la semana') : ''}
        ${it('revisar', 'alert', 'Para revisar', '<span class="cnt hot" data-cnt="revisar"></span>')}
        ${it('cuentas', 'bank', 'Cuentas')}
        <div class="grp-t">Tesorería</div>
        ${it('cheques', 'cheque', 'Cheques')}
        ${it('cobranzas', 'swap', 'Cobranzas y pagos', '<span class="cnt" data-cnt="recibos"></span>')}
        ${it('depositos', 'bank', 'Depósitos en efectivo')}
        ${it('movimientos', 'plus', 'Movimientos', '<span class="cnt" data-cnt="movs"></span>')}
        ${it('proximos', 'cal', 'Próximos días')}
        ${it('cashflow', 'chart', 'Cashflow')}
        ${it('archivo', 'doc', 'Archivo de tesorería')}
        ${it('resumen', 'copy', 'Resumen para el mail')}
        <div class="grp-t">Configuración</div>
        ${it('reglas', 'gear', 'Reglas por banco')}`;
  return `<div class="app">
    <aside class="side">
      <a class="brand" href="${rutaInicial()}"><img src="logo-negro.png" alt="Lucciano's"><span>Conciliaciones bancarias</span></a>
      <nav class="nav" aria-label="Secciones">${menu}</nav>
      <div class="me"><a class="av" href="#/micuenta" title="Mi cuenta">${esc(iniciales(S.user.nombre))}</a>
        <a class="who" href="#/micuenta"><b>${esc(persona(S.user.nombre || S.user.email))}</b><small>${esc(nombreRol())}</small></a>
        <div class="ibtns"><button class="ibtn" id="b-tema" title="Claro / oscuro" aria-label="Cambiar tema">${temaActual() === 'dark' ? ICO.sun : ICO.moon}</button><a class="ibtn" href="${PORTAL}" title="Volver al portal" aria-label="Volver al portal">${ICO.grid}</a></div></div>
    </aside>
    <div style="min-width:0">
      <header class="top"><img class="marca-m" src="logo-negro.png" alt="Lucciano's"><div class="crumbs">${r.miga}</div>
        <label class="buscar">${ICO.search}<input id="buscar-global" placeholder="Buscar…" aria-label="Buscar importe, concepto o cheque (Ctrl K)" title="Buscá por importe, concepto, cheque o proveedor (Ctrl K)"></label>
        ${S.rol === 'consulta' ? '<span class="tag">Solo consulta</span>' : ''}<span style="flex:1"></span>
        ${selectorSemana()}<button class="ibtn" id="b-actualizar" title="Actualizar" aria-label="Actualizar">${ICO.refresh}</button></header>
      <main id="vista"><div class="vacio"><span class="cargando"></span></div></main>
    </div></div>
    <nav class="mnav" aria-label="Secciones">
      ${esRecibos() ? `<a href="#/cobranzas" class="activo">${ICO.swap}Recibos<span class="cnt hot" data-cnt="recibos"></span></a><a href="#/micuenta" class="${a === '' ? 'activo' : ''}">${ICO.home}Mi cuenta</a>` : `
      <a href="#/inicio" class="${a === 'inicio' ? 'activo' : ''}">${ICO.home}Inicio</a>
      ${puedeConciliar() ? `<a href="#/movimientos" class="${a === 'movimientos' ? 'activo' : ''}">${ICO.plus}Movimientos</a>` : ''}
      <a href="#/revisar" class="${a === 'revisar' ? 'activo' : ''}">${ICO.alert}Revisar<span class="cnt hot" data-cnt="revisar"></span></a>
      <a href="#/cheques" class="${a === 'cheques' ? 'activo' : ''}">${ICO.cheque}Cheques</a>
      <a href="#/cashflow" class="${a === 'cashflow' ? 'activo' : ''}">${ICO.chart}Cashflow</a>`}
    </nav>`;
}
function pintarContadores() {
  const c = { revisar: S.sem ? totRevisar() : '', recibos: S.sem ? sinRecibo().length : '', movs: LB.info ? movsPendientes().length : '' };
  $$('[data-cnt]').forEach(x => { x.textContent = c[x.dataset.cnt] || ''; });
}
async function router() {
  if (!S.token) return vistaLogin();
  let h = location.hash === '#/copiar' ? '#/archivo' : location.hash;
  let r = RUTAS.find(x => x.re.test(h));
  if (!r || (esRecibos() && !r.recibos) || (r.conciliar && !puedeConciliar())) { h = rutaInicial(); history.replaceState(null, '', location.pathname + location.search + h); r = RUTAS.find(x => x.re.test(h)); }
  const m = h.match(r.re) || [];
  const clave = [S.user.id, S.rol, S.semId, (S.tablero?.semanas || []).map(s => s.id + s.estado).join(',')].join('|');
  if (S.marco !== clave || !$('#vista')) {
    $('#app').innerHTML = shell(r);
    S.marco = clave;
    conectarSelector();
  } else {
    $$('.side .nav a, .mnav a').forEach(a => { const on = a.getAttribute('href') === '#/' + r.nav; a.classList.toggle('activo', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    const cr = $('header.top .crumbs'); if (cr) cr.innerHTML = r.miga;
  }
  $('#b-actualizar').onclick = actualizar;
  $('#b-tema').onclick = alternarTema;
  const bg = $('#buscar-global');
  bg.value = S.q || '';
  bg.onkeydown = (e) => {
    if (e.key === 'Escape' && bg.value) { e.preventDefault(); bg.value = ''; return; }
    if (e.key !== 'Enter') return;
    S.q = bg.value.trim();
    if (location.hash === '#/buscar') router(); else location.hash = '#/buscar';
  };
  const redibujo = document.documentElement.classList.contains('redibujo-suave');
  if (!redibujo) window.scrollTo(0, 0);
  try {
    if (!S.sem && S.semId) await cargarSemana();
    await r.v($('#vista'), ...m.slice(1));
    pintarContadores();
  } catch (e) {
    if (S.token && $('#vista')) {
      $('#vista').innerHTML = `<div class="panel panel-pad"><h2>No se pudo cargar</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-acento" id="b-reint">${ICO.refresh}Reintentar</button></div>`;
      $('#b-reint').onclick = () => router();
    }
  }
}
async function actualizar() {
  const b = $('#b-actualizar');
  if (b) b.classList.add('girando');
  try {
    rapidaBorrar();
    try { localStorage.removeItem(rapidaClave('/api/semana/' + S.semId)); } catch (e) { /* sin storage */ }
    S.sem = null; S.marco = null;
    await cargarTablero();
    await router();
    toast('Actualizado');
  } catch (e) { toast(e.message, true); }
  finally { const x = $('#b-actualizar'); if (x) x.classList.remove('girando'); }
}
async function iniciar() {
  if (await canjearAcceso() === 'redirigiendo') return;
  if (!S.token) return vistaLogin();
  try {
    const r = await api('/api/yo');
    S.user = r.usuario; S.rol = r.rol;
    await cargarTablero();
    if (!esRecibos()) cargarLibro().then(pintarContadores).catch(() => null);
  } catch (e) { if (S.token) { $('#app').innerHTML = `<div class="vacio"><span class="grande">No se pudo conectar</span>${esc(e.message)}<p><button class="btn btn-acento" onclick="location.reload()">Reintentar</button></p></div>`; } return; }
  cargarPersonas(() => router());
  if (!location.hash || !RUTAS.some(x => x.re.test(location.hash))) history.replaceState(null, '', location.pathname + location.search + rutaInicial());
  await router();
}
window.addEventListener('hashchange', router);
document.addEventListener('DOMContentLoaded', iniciar);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { const b = $('#buscar-global'); if (b) { e.preventDefault(); b.focus(); b.select(); } }
});

// ---------------------------------------------------------------------------
//  Piezas comunes de las vistas
// ---------------------------------------------------------------------------
const kpi = (et, val, sub = '', { href = '', clase = '' } = {}) => href
  ? `<a class="kpi ${clase}" href="${href}"><div class="et">${et}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</a>`
  : `<div class="kpi ${clase}"><div class="et">${et}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
const segBtns = (opts, act, attr) => `<div class="seg">${opts.map(([k, t, n]) => `<button type="button" data-${attr}="${k}" class="${k === act ? 'on' : ''}">${t}${n !== undefined ? ` <b>${n}</b>` : ''}</button>`).join('')}</div>`;
const celda = (t, extra = '') => `<span class="celda-txt" title="${esc(t)}" ${extra}>${esc(t)}</span>`;
function sinSemana(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Conciliaciones bancarias</h1><p>Todavía no hay ninguna semana cargada.</p></div></div>
    <div class="panel"><div class="vacio"><span class="grande">Empezá por subir los extractos</span>${puedeConciliar() ? `<p><a class="btn btn-acento" href="#/extractos">${ICO.upload}Subir extractos</a></p>` : 'Cuando se cargue la primera semana va a aparecer acá.'}</div></div>`;
}
function saludo() { const h = new Date().getHours(); return h < 13 ? 'Buen día' : h < 20 ? 'Buenas tardes' : 'Buenas noches'; }

// ---------------------------------------------------------------------------
//  Inicio
// ---------------------------------------------------------------------------
function filaCta(c) {
  const d = ctaDatos(c.id);
  const e = estadoCta(c.id);
  const k = controlSaldo(c.id);
  const pend = pendientesDe(c.id).reduce((a, it) => a + movsPend(it), 0);
  const movs = d && !d.sinExtracto ? d.movs : 0;
  const pct = movs ? Math.floor((movs - pend) / movs * 1000) / 10 : 0;
  return `<tr class="click" data-ir="#/cuenta/${c.id}">
    <td class="nw"><b>${esc(c.nombre)}</b></td>
    <td class="num">${movs ? ent(movs) : '—'}</td>
    <td class="num">${movs ? String(pct).replace('.', ',') + ' %' : '—'}</td>
    <td class="num">${pend || '—'}</td>
    <td class="num">${k && k.banco !== null && k.banco !== undefined ? m$(k.banco, c.moneda) : '—'}</td>
    <td class="num ${k && k.dif ? 'txt-neg' : ''}">${k && k.dif !== null ? m$(k.dif, c.moneda) : '—'}</td>
    <td>${BADGE[e]}</td></tr>`;
}
const cabCtas = '<tr><th>Cuenta</th><th class="num">Movimientos</th><th class="num">Resueltos</th><th class="num">Para revisar</th><th class="num">Saldo del extracto</th><th class="num">Diferencia</th><th>Estado</th></tr>';
function conectarIr(el) { $$('[data-ir]', el).forEach(tr => tr.onclick = () => { location.hash = tr.dataset.ir; }); }
function proximos(n) {
  const g = G(); if (!g) return [];
  return (g.compromisos || []).filter(x => x.moneda === 'ARS' && catComp(x.det)).sort((a, b) => a.f.localeCompare(b.f)).slice(0, n);
}
async function vInicio(el) {
  if (!S.sem) return sinSemana(el);
  const s = S.sem.semana, g = G();
  const listas = CUENTAS.filter(c => ['ok', 'sinmov', 'sinext'].includes(estadoCta(c.id))).length;
  const faltan = CUENTAS.filter(c => estadoCta(c.id) === 'falta');
  const difs = CUENTAS.filter(c => estadoCta(c.id) === 'dif');
  const nRev = totRevisar(), nRec = sinRecibo().length;
  const totMovs = CUENTAS.reduce((a, c) => a + (ctaDatos(c.id)?.movs || 0), 0);
  const adeb = (g.cheques?.pendientes || []).filter(c => !chequeVencido(c));
  const primer = String(S.user.nombre || '').split(' ')[0];
  const hoyTxt = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  el.innerHTML = `<div class="encabezado"><div><h1>${saludo()}${primer ? ', ' + esc(primer) : ''}</h1><p>${esc(hoyTxt.charAt(0).toUpperCase() + hoyTxt.slice(1))} · semana del ${fF(s.desde)} al ${fF(s.hasta)} · ${s.estado === 'cerrada' ? 'cerrada' : 'abierta'} · el saldo de cada cuenta tiene que ser igual al del extracto</p></div>
      ${puedeConciliar() ? `<div class="acciones"><a class="btn btn-acento btn-grande" href="#/extractos">${ICO.upload}Subir extractos</a></div>` : ''}</div>
    ${faltan.length ? `<a class="panel panel-pad aviso-borrador" href="#/extractos">${ICO.upload}<span><b>Falta el extracto de ${esc(faltan.map(c => c.nombre).join(', '))}.</b> Se puede subir en cualquier momento: el resto de la semana ya queda conciliado.</span>${ICO.arrow}</a>` : ''}
    ${difs.map(c => `<a class="panel panel-pad aviso-borrador aviso-rojo" href="#/cuenta/${c.id}">${ICO.alert}<span><b>${esc(c.nombre)}: el saldo no coincide con el extracto.</b> Diferencia de ${m$(controlSaldo(c.id).dif, c.moneda)}${(() => { const k = controlSaldo(c.id); return k.inicial && Math.abs(k.dif - k.inicial) < 0.01 ? ', que ya venía de semanas anteriores' : ''; })()}.</span>${ICO.arrow}</a>`).join('')}
    ${(g.avisos || []).length ? `<div class="panel panel-pad aviso-borrador">${ICO.alert}<span>${g.avisos.map(esc).join('<br>')}</span></div>` : ''}
    <div class="kpis">
      ${kpi('Cuentas conciliadas', `${listas} de ${CUENTAS.length}`, 'Saldo igual al extracto', { clase: 'pista', href: '#/cuentas' })}
      ${kpi('Para revisar', nRev, nRev ? 'Movimientos con propuesta para confirmar' : 'Nada pendiente', { href: '#/revisar', clase: nRev ? 'alerta' : 'ok' })}
      ${kpi('Movimientos de la semana', ent(totMovs), totMovs ? `${String(Math.floor((totMovs - nRev) / totMovs * 10000) / 100).replace('.', ',')} % resueltos solos` : '—')}
      ${kpi('Recibos por hacer', nRec, 'Cobranzas sin recibo en el sistema', { href: '#/cobranzas' })}
    </div>
    <div class="panel" style="margin-bottom:16px"><div class="panel-titulo"><h2>Cuentas</h2><a class="btn btn-chico" href="#/archivo">${ICO.doc}Archivo de tesorería</a></div>
      <div class="tabla-wrap"><table><thead>${cabCtas}</thead><tbody>${CUENTAS.map(filaCta).join('')}</tbody></table></div></div>
    <div class="dos">
      <div class="panel"><div class="panel-titulo"><h2>Para revisar</h2><a class="btn btn-chico" href="#/revisar">Ver todo</a></div>
        <div class="tabla-wrap"><table class="no-tarjeta-chica"><tbody>${todosRevisar().filter(it => !resuelto(it)).slice(0, 8).map(it => `<tr class="click" data-ir="#/revisar"><td class="nw">${esc(nombreCta(it.cta))}</td><td>${celda(it.titulo)}</td><td class="num">${m$((it.banco[0] || it.archivo[0] || {}).i, monedaCta(it.cta))}</td></tr>`).join('') || '<tr><td class="muted">Nada pendiente.</td></tr>'}</tbody></table></div></div>
      <div class="panel"><div class="panel-titulo"><h2>Próximos días</h2><a class="btn btn-chico" href="#/cashflow">Ver cashflow</a></div>
        <div class="tabla-wrap"><table><tbody>${proximos(7).map(x => `<tr><td class="mono fecha">${fF(x.f)}</td><td>${celda(x.det)}</td><td class="num ${x.imp < 0 ? '' : 'txt-ok'}">${m$(x.imp)}</td></tr>`).join('')}
          ${adeb.length ? `<tr class="click" data-ir="#/cheques"><td class="nw">A debitar</td><td>${celda(adeb.length + ' cheques emitidos con fecha de pago cumplida')}</td><td class="num">${m$(-adeb.reduce((a, c) => a + c.imp, 0))}</td></tr>` : ''}</tbody></table></div></div>
    </div>`;
  conectarIr(el);
}
function vCuentas(el) {
  if (!S.sem) return sinSemana(el);
  el.innerHTML = `<div class="encabezado"><div><h1>Cuentas</h1><p>Una cuenta queda conciliada cuando todos sus movimientos tienen su renglón y el saldo es igual al del extracto.</p></div></div>
    <div class="panel"><div class="tabla-wrap"><table><thead>${cabCtas}</thead><tbody>${CUENTAS.map(filaCta).join('')}</tbody></table></div></div>`;
  conectarIr(el);
}

// ---------------------------------------------------------------------------
//  Extractos de la semana: se leen y se cruzan en el navegador
// ---------------------------------------------------------------------------
const TIPO_ARCH = { archivo: 'Archivo de tesorería', banco: 'Extracto', pagos: 'Órdenes de pago', recibos: 'Recibos emitidos', cartera: 'Cheques en cartera', emitidos: 'Cheques emitidos', liquidacion: 'Liquidación de comex', desconocido: 'No reconocido' };
// Lo que falta subir para conciliar completo
function faltantes(sub, libro) {
  const tiene = (t) => sub.archivos.some(a => a.tipo === t);
  const out = CUENTAS.filter(c => !sub.archivos.some(a => a.tipo === 'banco' && a.cuenta === c.id)).map(c => 'extracto de ' + c.nombre);
  if (!libro && !tiene('archivo')) out.unshift('archivo de tesorería');
  if (!tiene('pagos')) out.push('órdenes de pago (Pagos)');
  if (!tiene('recibos')) out.push('recibos emitidos');
  if (!tiene('cartera')) out.push('cheques en cartera');
  if (!tiene('emitidos')) out.push('cheques emitidos del Galicia');
  return out;
}
async function vExtractos(el) {
  if (!LB.info) await cargarLibro().catch(() => null);
  if (!S.subida) {
    const def = window.Motor.semanaPorDefecto(hoyISO());
    S.subida = { desde: def.desde, hasta: def.hasta, archivos: [] };
    S.guardados = await archivosGuardados();
    if (location.hash !== '#/extractos') return;
  }
  const sub = S.subida;
  const filas = sub.archivos.map((a, i) => `<tr><td>${celda(a.nombre)}</td><td>${esc(TIPO_ARCH[a.tipo] || a.tipo)}</td>
      <td>${a.tipo === 'banco' ? `<select data-cta="${i}" class="filtro-sel">${CUENTAS.map(c => `<option value="${c.id}" ${a.cuenta === c.id ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}<option value="" ${!a.cuenta ? 'selected' : ''}>Elegir la cuenta…</option></select>` : (a.tipo === 'liquidacion' ? '<span class="muted small">Se usa en “Para revisar”</span>' : '—')}</td>
      <td>${a.tipo === 'desconocido' ? '<span class="badge b-error_shares">No se reconoce</span>' : a.tipo === 'banco' && !a.cuenta ? '<span class="badge b-warn">Elegí la cuenta</span>' : a.tipo === 'archivo' && LB.info && LB.info.version ? '<span class="badge b-aviso">No hace falta</span>' : '<span class="badge b-ok">Leído</span>'}</td>
      <td class="num"><button class="btn btn-ghost btn-chico" data-quitar="${i}" title="Quitar" aria-label="Quitar">${ICO.x}</button></td></tr>`).join('');
  const tiene = (t) => sub.archivos.some(a => a.tipo === t);
  const libro = LB.info && LB.info.version;
  const cerrada = (S.tablero?.semanas || []).find(s => s.desde === sub.desde && s.hasta === sub.hasta && s.estado === 'cerrada');
  const faltan = faltantes(sub, libro);
  el.innerHTML = `<div class="encabezado"><div><h1>Extractos de la semana</h1><p>Subí todos los archivos juntos, tal como se descargan: los extractos de cada banco y las bajadas del sistema.${libro ? ' El archivo de tesorería ya está en la app, con los movimientos cargados.' : ' También el archivo de tesorería.'} La app reconoce cada uno y cruza la semana en esta compu; al servidor va solo el resultado.</p></div></div>
    ${cerrada ? `<div class="panel panel-pad aviso-borrador" style="margin-bottom:16px">${ICO.lock}<span>La semana del ${fF(sub.desde)} al ${fF(sub.hasta)} <b>ya está cerrada</b>: lo conciliado ya está en el archivo de tesorería. Elegí otras fechas.</span></div>` : ''}
    <div class="panel panel-pad" style="margin-bottom:16px">
      <div class="fila" style="align-items:end;margin-bottom:14px">
        <div class="campo"><label for="s-desde">Desde (viernes)</label><input type="date" id="s-desde" required value="${sub.desde}"></div>
        <div class="campo"><label for="s-hasta">Hasta (jueves)</label><input type="date" id="s-hasta" required value="${sub.hasta}"></div>
      </div>
      <label class="drop" id="drop" tabindex="0">${ICO.upload}<span>Arrastrá los archivos acá o tocá para elegirlos</span><small class="muted">.xls, .xlsx, .csv, .pdf o .tif · extractos, archivo de tesorería, órdenes de pago, recibos, cheques en cartera y cheques emitidos</small><input type="file" id="f-arch" multiple hidden></label>
    </div>
    ${S.guardados && S.guardados.archivos.length ? `<div class="panel panel-pad dep-carga" style="margin-bottom:16px"><span><b>Los ${ent(S.guardados.archivos.length)} archivos de la última conciliación siguen en esta computadora</b> (${fF(S.guardados.desde)} al ${fF(S.guardados.hasta)}). Se pueden traer y agregar solo lo que falte.</span><button class="btn" id="b-recuperar">${ICO.refresh}Usar esos archivos</button></div>` : ''}
    ${sub.archivos.length ? `<div class="panel" style="margin-bottom:16px"><div class="panel-titulo"><h2>Archivos</h2><span class="ayuda">${sub.archivos.length} archivos</span></div>
      <div class="tabla-wrap"><table><thead><tr><th>Archivo</th><th>Qué es</th><th>Cuenta</th><th>Estado</th><th></th></tr></thead><tbody>${filas}</tbody></table></div>
      <div class="panel-pad small" style="border-top:1px solid var(--line)">${faltan.length ? `<div class="falta-lista">${ICO.alert}<span><b>Falta:</b> ${faltan.map(esc).join(' · ')}</span></div>` : `<div class="falta-ok">${ICO.check}<span>Está todo: los extractos de todas las cuentas y las bajadas del sistema.</span></div>`}
        ${libro ? `<div class="muted" style="margin-top:6px">Archivo de tesorería: el de la app${movsPendientes().length ? `, con ${ent(movsPendientes().length)} movimientos cargados` : ''}.</div>` : ''}</div></div>
      <div class="acciones" style="justify-content:flex-end"><button class="btn btn-acento btn-grande" id="b-conciliar" ${(libro || tiene('archivo')) && !cerrada && sub.archivos.some(a => a.tipo === 'banco' && a.cuenta) ? '' : 'disabled'}>${ICO.swap}Conciliar la semana</button></div>` : ''}
    <div id="res-conc"></div>`;
  // La pantalla se redibuja solo si cambia un aviso y cuando se terminó de escribir (si no, se pierde el cursor a mitad de la fecha)
  const avisos = () => JSON.stringify([!!(S.tablero?.semanas || []).find(s => s.desde === sub.desde && s.hasta === sub.hasta && s.estado === 'cerrada'), faltantes(sub, libro)]);
  const antes = avisos();
  const alElegir = (k) => (e) => {
    const v = e.target.value; if (!/^20\d\d-\d\d-\d\d$/.test(v)) return;
    sub[k] = v; clearTimeout(S.tFecha);
    S.tFecha = setTimeout(() => {
      if (location.hash !== '#/extractos' || !$('#s-desde')) return;
      // si la semana quedó al revés, el final pasa a ser el jueves siguiente (o ayer, si todavía no llegó)
      if (k === 'desde' && sub.hasta < sub.desde) { const fin = window.Motor.sumarDias(sub.desde, 6), ayer = window.Motor.sumarDias(hoyISO(), -1); sub.hasta = fin <= ayer ? fin : ayer < sub.desde ? sub.desde : ayer; $('#s-hasta').value = sub.hasta; }
      if ($('#cal-pop') || avisos() === antes) return;
      const id = document.activeElement && document.activeElement.id; vExtractos(el); if (id && $('#' + id)) $('#' + id).focus();
    }, v && e.isTrusted ? 900 : 0);
  };
  $('#s-desde').onchange = alElegir('desde');
  $('#s-hasta').onchange = alElegir('hasta');
  const br = $('#b-recuperar'); if (br) br.onclick = () => recuperarArchivos(el);
  const drop = $('#drop'), inp = $('#f-arch');
  drop.onclick = (e) => { if (e.target !== inp) inp.click(); };
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('sobre'); };
  drop.ondragleave = () => drop.classList.remove('sobre');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('sobre'); agregarArchivos(e.dataTransfer.files, el); };
  inp.onchange = () => agregarArchivos(inp.files, el);
  $$('[data-quitar]', el).forEach(b => b.onclick = () => { sub.archivos.splice(Number(b.dataset.quitar), 1); vExtractos(el); });
  $$('[data-cta]', el).forEach(s => s.onchange = () => { sub.archivos[Number(s.dataset.cta)].cuenta = s.value || null; vExtractos(el); });
  const bc = $('#b-conciliar'); if (bc) bc.onclick = async () => {
    const f = faltantes(sub, libro);
    if (f.length && !(await confirmar(`Falta: ${f.join(', ')}.\n\nSin eso, lo de esas cuentas o bajadas queda sin cruzar.`, { boton: 'Conciliar igual' }))) return;
    conciliar(el, bc);
  };
}
async function agregarArchivos(lista, el) {
  const sub = S.subida;
  if (!window.XLSX) { toast('No cargó la librería de Excel. Revisá la conexión y recargá.', true); return; }
  for (const f of [...lista]) {
    try {
      const buf = await f.arrayBuffer(), a = window.Motor.leerArchivo(f.name, buf); a._buf = buf;
      // si ya había uno de la misma cuenta o tipo único, se reemplaza
      const igual = sub.archivos.findIndex(x => (a.tipo === 'banco' && x.tipo === 'banco' && x.cuenta && x.cuenta === a.cuenta) || (['archivo', 'pagos', 'recibos', 'cartera'].includes(a.tipo) && x.tipo === a.tipo) || x.nombre === a.nombre);
      if (igual >= 0) sub.archivos.splice(igual, 1, a); else sub.archivos.push(a);
    } catch (e) { sub.archivos.push({ nombre: f.name, tipo: 'desconocido' }); toast(`${f.name}: ${e.message}`, true); }
  }
  vExtractos(el);
}
// Lo aprendido (CUIT → cómo se escribe) viaja de una semana a la siguiente, con lo que se corrigió a mano
async function aprendidoAntes(desde) {
  try {
    const l = (S.tablero?.semanas || []).filter(x => x.desde <= desde).sort((a, b) => a.desde.localeCompare(b.desde)).slice(-3);
    const px = { aprendido: {} }; let carteraAntes = [];
    for (const s of l) {
      const d = S.sem && S.sem.semana.id === s.id ? S.sem : await api('/api/semana/' + s.id);
      for (const [k, v] of Object.entries(d.partes.general?.aprendido || {})) if (!px.aprendido[k] || v.varios) px.aprendido[k] = v;
      for (const c of CUENTAS) for (const it of (d.partes['cta:' + c.id]?.revisar || [])) { const x = d.decisiones[it.id]?.datos; if (x?.accion === 'renglon' && it.banco[0]) { const k = window.Motor.claveDe(it.banco[0]); if (k && px.aprendido[k] && !px.aprendido[k].varios && it.prop && !it.prop.seguro && px.aprendido[k].det === it.prop.det) delete px.aprendido[k]; window.Motor.aprender(px, it.banco[0], x.det, x.tipo); } }
      if (s.desde < desde) carteraAntes = d.partes.general?.cartera || []; // los cheques depositados esta semana estaban en cartera la anterior
    }
    return { aprendido: px.aprendido, carteraAntes };
  } catch (e) { return {}; }
}
// Los archivos de la última conciliación quedan en esta compu: para agregar uno que faltó no hay que subir todo de nuevo
const bdArch = () => new Promise((ok, mal) => { const r = indexedDB.open('conciliaciones', 1); r.onupgradeneeded = () => r.result.createObjectStore('archivos'); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
const claveArch = () => 'ultimos.' + (localStorage.getItem('herr_uid') || '');
async function guardarArchivos(sub) {
  const v = { desde: sub.desde, hasta: sub.hasta, archivos: sub.archivos.filter(a => a._buf).map(a => ({ nombre: a.nombre, cuenta: a.cuenta || null, buf: a._buf })) };
  try { const b = await bdArch(); b.transaction('archivos', 'readwrite').objectStore('archivos').put(v, claveArch()); } catch (e) { /* sin lugar o modo privado: se suben de nuevo */ }
}
async function archivosGuardados() {
  try { const b = await bdArch(); return await new Promise((ok) => { const r = b.transaction('archivos').objectStore('archivos').get(claveArch()); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); }); } catch (e) { return null; }
}
async function recuperarArchivos(el) {
  const v = S.guardados; if (!v || !S.subida) return;
  const b = $('#b-recuperar'); if (b) { b.disabled = true; b.innerHTML = '<span class="cargando"></span>Trayendo los archivos…'; await new Promise(r => setTimeout(r, 30)); }
  S.subida.desde = v.desde; S.subida.hasta = v.hasta;
  for (const x of v.archivos) { try { const a = window.Motor.leerArchivo(x.nombre, x.buf); if (x.cuenta) a.cuenta = x.cuenta; a._buf = x.buf; const igual = S.subida.archivos.some(y => (a.tipo === 'banco' && y.tipo === 'banco' && y.cuenta && y.cuenta === a.cuenta) || (['archivo', 'pagos', 'recibos', 'cartera'].includes(a.tipo) && y.tipo === a.tipo) || y.nombre === a.nombre); if (!igual) S.subida.archivos.push(a); } catch (e) { /* se ignora */ } }
  S.guardados = null; vExtractos(el);
}
async function conciliar(el, btn) {
  const sub = S.subida;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sub.desde) || !/^\d{4}-\d{2}-\d{2}$/.test(sub.hasta) || sub.desde > sub.hasta) { toast('Revisá las fechas de la semana.', true); return; }
  btn.disabled = true; btn.innerHTML = '<span class="cargando"></span>Conciliando…';
  await new Promise(r => setTimeout(r, 30));
  let res, libro = null;
  try {
    let archivos = sub.archivos.filter(a => a.tipo !== 'desconocido');
    const info = await refrescarLibro().catch(() => LB.info);
    if (info && info.version) {
      btn.innerHTML = '<span class="cargando"></span>Armando el archivo de tesorería…';
      const r = await armarLibro({ corte: sub.hasta });
      archivos = [...archivos.filter(a => a.tipo !== 'archivo'), window.Motor.leerArchivo('Archivo de tesorería (app).xlsx', r.buf)];
      libro = { version: r.version, hasta: r.hasta, movimientos: r.pend };
      btn.innerHTML = '<span class="cargando"></span>Conciliando…';
      await new Promise(z => setTimeout(z, 30));
    }
    res = window.Motor.conciliarSemana(archivos, { desde: sub.desde, hasta: sub.hasta, ...(await aprendidoAntes(sub.desde)) });
    guardarArchivos(sub);
  } catch (e) { btn.disabled = false; btn.innerHTML = `${ICO.swap}Conciliar la semana`; toast('No se pudo conciliar: ' + e.message, true); return; }
  // partes: lo general y cada cuenta por separado
  const partes = { general: { desde: res.desde, hasta: res.hasta, generado: res.generado, avisos: res.avisos, archivos: res.archivos, compromisos: res.compromisos, cheques: res.cheques, cartera: res.cartera, cobranzas: res.cobranzas, pagos: res.pagos, chequesNuevos: res.chequesNuevos, aprendido: res.aprendido, descripciones: res.descripciones, motor: window.Motor.VERSION, libro } };
  for (const c of res.cuentas) partes['cta:' + c.id] = { ...c, copiar: res.copiar[c.id] || null };
  const resumen = {
    revisar_ids: res.cuentas.flatMap(c => c.revisar.map(it => it.id)),
    recibos_ids: res.cobranzas.filter(x => !x.recibo).map(x => x.id),
    diferencias: 0,
    cuentas: res.cuentas.map(c => ({ id: c.id, movs: c.movs || 0, sinExtracto: !!c.sinExtracto })),
  };
  // se muestra al instante; se guarda por detrás
  const previo = (S.tablero?.semanas || []).find(s => s.desde === res.desde && s.hasta === res.hasta);
  const decPrev = previo && S.sem && S.sem.semana.id === previo.id ? S.sem.decisiones : {};
  S.sem = { semana: { id: previo ? previo.id : -1, desde: res.desde, hasta: res.hasta, estado: previo ? previo.estado : 'abierta', resumen }, partes, decisiones: decPrev || {}, _local: true };
  S.semId = S.sem.semana.id;
  resumen.diferencias = CUENTAS.filter(c => { const k = controlSaldo(c.id); return k && k.dif !== null && Math.abs(k.dif) >= 0.01; }).length;
  S.subida = null;
  toast('Semana conciliada. Se guarda en segundo plano.');
  location.hash = '#/inicio';
  try {
    const r = await api('/api/semanas', { method: 'POST', body: { desde: res.desde, hasta: res.hasta, resumen, partes } });
    S.semId = r.id; S.sem.semana.id = r.id; delete S.sem._local;
    try { localStorage.setItem('conc_sem', String(r.id)); } catch (e) { /* sin storage */ }
    if (!previo) S.sem.decisiones = {};
    else { const d = await apiRed('/api/semana/' + r.id); S.sem.decisiones = d.decisiones; }
    guardarSemanaLocal();
    await cargarTablero(); S.marco = null; router();
    toast('Semana guardada');
    traerCF(() => { if (location.hash === '#/revisar' && !CF.trayendo) redibujar(); });
  } catch (e) {
    toast('La semana no se guardó: ' + e.message + '. Volvé a conciliar para reintentar.', true);
  }
}

// ---------------------------------------------------------------------------
//  Para revisar
// ---------------------------------------------------------------------------
function tarjetaRev(it) {
  const d = dec(it.id); const hecho = !!d;
  const mon = monedaCta(it.cta);
  const banco = it.banco.reduce((a, x) => a + x.i, 0), archivo = it.archivo.reduce((a, x) => a + x.i, 0);
  let ayuda = '', acciones = '';
  const puede = puedeConciliar() && S.sem.semana.estado !== 'cerrada';
  switch (it.tipo) {
    case 'suma': ayuda = 'Los importes suman exacto. Confirmá que corresponden.'; acciones = `<button class="btn btn-acento" data-ok="${esc(it.id)}">${ICO.check}Confirmar</button><button class="btn" data-renglon="${esc(it.id)}">${ICO.plus}No corresponde: cargar renglón</button>`; break;
    case 'comex': ayuda = `El banco debitó ${m$(Math.abs(it.dif), mon)} más que el renglón. Con la liquidación, abrí la diferencia en comisiones, IVA y percepciones.`; acciones = `<button class="btn btn-acento" data-abrir="${esc(it.id)}">${ICO.doc}Abrir con la liquidación</button>`; break;
    case 'cuota': ayuda = `El banco debitó ${m$(it.banco[0].i, mon)} y el renglón dice ${m$(it.archivo[0].i, mon)}. Al confirmar, el renglón toma el importe del banco y se anota el importe original al lado.`; acciones = `<button class="btn btn-acento" data-ok="${esc(it.id)}">${ICO.check}Confirmar</button>`; break;
    case 'sin_renglon': ayuda = it.banco[0].i < 0 ? 'Salió del banco y no está en el archivo de tesorería. Hay que indicar qué es para que se sume.' : 'No hay ningún renglón del archivo con este importe. Se carga el detalle para que se sume al archivo.'; acciones = `<button class="btn btn-acento" data-renglon="${esc(it.id)}">${ICO.plus}Cargar renglón</button>`;
      { const pr = propuesta(it); if (pr.det && (pr.seguro || window.Motor.ES_HABERES(it.banco[0].c))) { ayuda = `${pr.por}. Al confirmar se carga como “${(pr.tipo ? pr.tipo + ' · ' : '') + pr.det}”.`; acciones = `<button class="btn btn-acento" data-propok="${esc(it.id)}">${ICO.check}Cargar renglón</button><button class="btn" data-renglon="${esc(it.id)}">${ICO.plus}Otro detalle</button>`; } } break;
    case 'sin_banco': ayuda = 'Este renglón del archivo no tiene movimiento en el banco en la semana. Revisá si se cargó con otro importe o si todavía no se debitó.'; acciones = `<button class="btn" data-visto="${esc(it.id)}">${ICO.check}Revisado: queda pendiente</button>`; break;
    case 'cheque': ayuda = 'Está en el listado de cheques emitidos del banco pero no en el archivo de tesorería.'; acciones = `<button class="btn" data-visto="${esc(it.id)}">${ICO.check}Revisado</button>`; break;
  }
  const filasProp = [];
  if (d && d.datos?.accion === 'abrir') d.datos.partes.forEach(p => filasProp.push(`<tr><td>Apertura</td><td>${celda(window.Motor.NOMBRE_CAT[p.cat] || p.cat)}</td><td class="num">${m$(p.imp, mon)}</td><td>${celda('Se suma al renglón del mes')}</td></tr>`));
  if (d && d.datos?.accion === 'renglon') filasProp.push(`<tr><td>Nuevo</td><td>${celda((d.datos.tipo ? d.datos.tipo + ' · ' : '') + d.datos.det)}</td><td class="num">${m$(it.banco[0]?.i, mon)}</td><td>${celda('Renglón nuevo del archivo')}</td></tr>`);
  const difTot = r2(banco - archivo - (d?.datos?.partes || []).reduce((a, p) => a + p.imp, 0) - (d?.datos?.accion === 'renglon' ? banco : 0));
  return `<div class="panel ${hecho ? '' : (it.tipo === 'sin_banco' || it.tipo === 'comex' ? 'rev-falta' : 'rev-listo')}" style="margin-bottom:16px">
    <div class="panel-titulo"><div class="rev-tit"><span class="badge ${hecho ? 'b-ok' : 'b-acc'}">${hecho ? 'Resuelto' : esc(TIPO_TXT[it.tipo] || it.tipo)}</span><h2>${esc(it.titulo)}</h2></div><span class="ayuda">${esc(nombreCta(it.cta))} · ${fF((it.banco[0] || it.archivo[0] || {}).f)}</span></div>
    <div class="panel-pad">
      <p class="muted" style="margin:0 0 12px">${esc(hecho ? `Resuelto por ${persona(d.por)} el ${fFH(d.at)}.` : ayuda)}${d?.datos?.nota ? ' · ' + esc(d.datos.nota) : ''}</p>
      <div class="tabla-wrap"><table class="rev-tabla"><thead><tr><th>Lado</th><th>Concepto</th><th class="num">Importe</th><th>Fecha</th></tr></thead><tbody>
        ${it.banco.map(x => `<tr><td>Banco</td><td>${celda(x.c, 'class="celda-txt mono"')}</td><td class="num">${m$(x.i, mon)}</td><td class="mono fecha">${fF(x.f)}</td></tr>`).join('')}
        ${it.archivo.map(x => `<tr><td>Archivo</td><td>${celda((x.tipo ? x.tipo + ' · ' : '') + x.det)}</td><td class="num">${m$(x.i, mon)}</td><td class="mono fecha">${fF(x.f)}</td></tr>`).join('')}
        ${filasProp.join('')}
        ${it.banco.length && (it.archivo.length || filasProp.length) ? `<tr class="rev-tot"><td></td><td><b>Diferencia</b></td><td class="num"><b class="${Math.abs(difTot) >= 0.01 ? 'txt-neg' : 'txt-ok'}">${m$(difTot, mon)}</b></td><td></td></tr>` : ''}
      </tbody></table></div>
      ${puede ? `<div class="acciones" style="margin-top:14px">${hecho ? `<button class="btn" data-deshacer="${esc(it.id)}">${ICO.x}Deshacer</button>` : acciones}</div>` : ''}
    </div></div>`;
}
function conectarRev(el) {
  const it = (id) => todosRevisar().find(x => x.id === id);
  $$('[data-ok]', el).forEach(b => b.onclick = () => decidir(b.dataset.ok, { accion: 'ok' }, 'Confirmado'));
  $$('[data-visto]', el).forEach(b => b.onclick = () => pedirNota(it(b.dataset.visto)));
  $$('[data-deshacer]', el).forEach(b => b.onclick = () => decidir(b.dataset.deshacer, null, 'Deshecho'));
  $$('[data-renglon]', el).forEach(b => b.onclick = () => cargarRenglon(it(b.dataset.renglon)));
  $$('[data-abrir]', el).forEach(b => b.onclick = () => abrirComex(it(b.dataset.abrir)));
  $$('[data-propok]', el).forEach(b => b.onclick = () => { const pr = propuesta(it(b.dataset.propok)); decidir(b.dataset.propok, { accion: 'renglon', det: pr.det, tipo: pr.tipo || '', nota: '' }, 'Renglón cargado'); });
}
function pedirNota(it) {
  modal(`<h2>Revisado</h2><p class="muted">Dejá una nota para la próxima semana (opcional).</p>
    <div class="campo"><label for="n-txt">Nota</label><input id="n-txt" maxlength="200" placeholder="Ej. se debita la semana que viene"></div>
    <div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.check}Guardar</button></div>`, {
    alMontar: (m, cerrar) => { $('[data-no]', m).onclick = cerrar; $('[data-si]', m).onclick = () => { const nota = $('#n-txt', m).value.trim(); cerrar(); decidir(it.id, { accion: 'visto', nota }, 'Guardado'); }; },
  });
}
function cargarRenglon(it) {
  const mov = it.banco[0] || {};
  modal(`<h2>Cargar renglón</h2><p class="muted">${esc(mov.c || '')} · ${fF(mov.f)} · <b>${m$(mov.i, monedaCta(it.cta))}</b>. Escribilo como va en el archivo de tesorería.</p>
    <div class="fila"><div class="campo" style="max-width:120px"><label for="r-tipo">Tipo Op.</label><input id="r-tipo" maxlength="8" value="${esc(propuesta(it).tipo || '')}" placeholder="R, OP o -"></div>
    <div class="campo" style="flex:1"><label for="r-det">Detalle</label><input id="r-det" maxlength="160" value="${esc(propuesta(it).det || '')}" placeholder="Ej. Depósito en efectivo - Paso"></div></div>
    <div class="campo"><label for="r-nota">Nota (opcional)</label><input id="r-nota" maxlength="160"></div>
    <div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.check}Guardar</button></div>`, {
    alMontar: (m, cerrar) => {
      $('[data-no]', m).onclick = cerrar;
      $('[data-si]', m).onclick = () => {
        const det = $('#r-det', m).value.trim(); if (det.length < 3) { toast('Escribí el detalle del renglón.', true); return; }
        cerrar(); decidir(it.id, { accion: 'renglon', det, tipo: $('#r-tipo', m).value.trim(), nota: $('#r-nota', m).value.trim() }, 'Renglón cargado');
      };
    },
  });
}
function abrirComex(it) {
  const mon = monedaCta(it.cta), dif = it.dif;
  const CATS = [['COM_COMEX', 'Comisiones comex'], ['IVA_COMEX', 'IVA comex'], ['PERCEP_IVA_COMEX', 'Percepción IVA comex'], ['COM', 'Comisiones bancarias'], ['IVA', 'IVA'], ['PERCEP_IVA', 'Percepción IVA'], ['IMP', 'Impuesto débitos y créditos'], ['SELLOS', 'Sellos']];
  modal(`<h2>Abrir con la liquidación</h2><p class="muted">Diferencia a abrir: <b>${m$(dif, mon)}</b>. Copiá los importes de la liquidación del banco (comisión, IVA, percepción). Tienen que sumar la diferencia.</p>
    <div id="ab-filas">${CATS.slice(0, 3).map(([k, t]) => `<div class="fila ab-f"><div class="campo" style="flex:1"><label>${t}</label><input class="num ab-imp" data-cat="${k}" inputmode="decimal" placeholder="0,00"></div></div>`).join('')}</div>
    <details style="margin:4px 0 12px"><summary class="small muted" style="cursor:pointer">Otros conceptos</summary>${CATS.slice(3).map(([k, t]) => `<div class="fila ab-f"><div class="campo" style="flex:1"><label>${t}</label><input class="num ab-imp" data-cat="${k}" inputmode="decimal" placeholder="0,00"></div></div>`).join('')}</details>
    <p class="small" id="ab-tot"></p>
    <div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si disabled>${ICO.check}Guardar</button></div>`, {
    alMontar: (m, cerrar) => {
      const leer = () => $$('.ab-imp', m).map(i => ({ cat: i.dataset.cat, imp: -Math.abs(window.Motor.num(i.value)) * Math.sign(-dif || -1) })).filter(p => p.imp);
      const pintar = () => { const s = r2(leer().reduce((a, p) => a + p.imp, 0)); const ok = cent(s) === cent(dif); $('#ab-tot', m).innerHTML = `Suma: <b>${m$(s, mon)}</b> · ${ok ? '<span class="txt-ok">cuadra con la diferencia</span>' : `<span class="txt-neg">faltan ${m$(r2(dif - s), mon)}</span>`}`; $('[data-si]', m).disabled = !ok; };
      $$('.ab-imp', m).forEach(i => i.oninput = pintar); pintar();
      $('[data-no]', m).onclick = cerrar;
      $('[data-si]', m).onclick = () => { const partes = leer(); cerrar(); decidir(it.id, { accion: 'abrir', partes }, 'Apertura guardada'); };
    },
  });
}
// Renglón propuesto para un movimiento sin renglón: primero la caja fuerte, después lo que dedujo la conciliación
function propuesta(it) {
  const dp = cruceDe(it.id);
  if (dp && identificado(dp)) return { det: detDep(dp), tipo: '', por: dp.como === 'manual' ? 'Local elegido a mano' : dp.como === 'diferencia' ? `Caja fuerte, con diferencia de ${m0(Math.abs(dp.dif))}` : 'Caja fuerte de Shares', seguro: dp.como !== 'diferencia' };
  if (dp && dp.dudas.length) return { det: '', tipo: '', por: 'Puede ser: ' + dp.dudas.join(' o '), seguro: false };
  if (it.prop) return it.prop;
  // semana conciliada antes de que existieran las propuestas: se deduce con lo que quedó guardado
  if (!it.banco[0]) return { det: '', tipo: '', por: '', seguro: false };
  if (!S.pxViejo || S.pxViejo.sem !== S.sem) S.pxViejo = { sem: S.sem, px: window.Motor.contextoPropuestas({ hojas: {}, extractos: {}, recibos: [], pagos: [], cartera: G().cartera || [], usadosR: new Set(), usadosOP: new Set(), cuentas: [], desde: S.sem.semana.desde }) };
  return window.Motor.proponer(it.cta, it.banco[0], S.pxViejo.px);
}
function vRevisar(el) {
  if (!S.sem) return sinSemana(el);
  if (!cfDatos() && !esRecibos() && !CF.pidiendo) { CF.pidiendo = true; cargarCF().catch(() => null).finally(() => { CF.pidiendo = false; if (cfDatos() && location.hash === '#/revisar' && !ocupadoParaRedibujar()) redibujar(); }); }
  const todos = todosRevisar(), rev = todos.filter(it => !resuelto(it)), hechos = todos.filter(it => decMano(it.id));
  const sola0 = todos.filter(it => it.tipo === 'sin_renglon' && !decMano(it.id) && dec(it.id)).map(it => ({ it, d: dec(it.id) })), clas = sola0.filter(x => x.d.clasificar), sola = sola0.filter(x => !x.d.clasificar), dudas = sola.filter(x => x.d.duda);
  const L = { rev, clas, sola, hechos }, f = L[S.filtro.rev] ? S.filtro.rev : 'rev';
  const difs = CUENTAS.filter(c => estadoCta(c.id) === 'dif'), puede = puedeConciliar() && S.sem.semana.estado !== 'cerrada';
  const AYUDA = {
    rev: 'Solo lo que necesita una respuesta: egresos que la app no reconoce, cuotas con otro importe, pagos al exterior y renglones sin movimiento en el banco.',
    clas: 'El saldo ya los toma, pero el banco no dice lo suficiente: falta el local, el sindicato o el cliente. Se clasifican una vez y la app los recuerda para las semanas siguientes.',
    sola: 'Movimientos del banco que la app pasa sola al archivo. No hay que hacer nada; si un detalle no está bien, se corrige en la misma tabla.',
    hechos: 'Lo que se resolvió o se corrigió a mano. Se puede deshacer.',
  };
  const vacio = (t, x = '') => `<div class="panel"><div class="vacio"><span class="grande">${t}</span>${x}</div></div>`;
  const l = f === 'rev' ? rev : hechos, max = S.verRev || 40;
  const cuerpo = f === 'clas' ? (clas.length ? tablaSola(clas, [], puede, true) : vacio('Nada para clasificar', 'Todos los renglones tienen su detalle.')) : f === 'sola' ? (sola.length ? tablaSola(sola, dudas, puede) : vacio('Nada cargado por la app', 'Todos los movimientos de la semana ya estaban en el archivo.'))
    : l.length ? l.slice(0, max).map(tarjetaRev).join('') + (l.length > max ? `<div class="acciones" style="justify-content:center"><button class="btn" id="rev-mas">Ver más (${ent(l.length - max)})</button></div>` : '')
    : f === 'rev' ? vacio('Nada para revisar', 'La semana está resuelta.') : vacio('Todavía no se resolvió nada a mano');
  el.innerHTML = `<div class="encabezado"><div><h1>Para revisar</h1><p>${AYUDA[f]}</p></div></div>
    ${rev.length + sola.length && puede && G().motor !== window.Motor.VERSION ? `<a class="panel panel-pad aviso-borrador" href="#/extractos">${ICO.refresh}<span><b>La app mejoró desde que se concilió esta semana.</b> Lo que está en pantalla ya se repasó con las reglas nuevas. Al volver a conciliar con los archivos reconoce más nombres de clientes.</span>${ICO.arrow}</a>` : ''}
    ${difs.map(c => { const k = controlSaldo(c.id); return `<a class="panel panel-pad aviso-borrador aviso-rojo" href="#/cuenta/${c.id}">${ICO.alert}<span><b>${esc(c.nombre)} · diferencia de saldo de ${m$(k.dif, c.moneda)}.</b> ${k.inicial && Math.abs(k.dif - k.inicial) < 0.01 ? 'Ya venía de semanas anteriores: los movimientos de esta semana cierran.' : k.modo === 'cerrado' ? 'El “Saldo ok” del archivo no coincide con el extracto.' : 'Con lo conciliado, el saldo del archivo no llega al del extracto.'}</span>${ICO.arrow}</a>`; }).join('')}
    ${segBtns([['rev', 'Para revisar', rev.length], ['clas', 'Para clasificar', clas.length], ['sola', 'Cargados por la app', sola.length], ['hechos', 'Resueltos a mano', hechos.length]], f, 'frev')}
    ${cuerpo}`;
  $$('[data-frev]', el).forEach(b => b.onclick = () => { S.filtro.rev = b.dataset.frev; S.verRev = 0; vRevisar(el); });
  const mas = $('#rev-mas'); if (mas) mas.onclick = () => { S.verRev = max + 80; vRevisar(el); };
  if (f === 'sola' || f === 'clas') conectarSola(el, f === 'sola' ? sola : clas); else conectarRev(el);
}
function tablaSola(sola, dudas, puede, clas) {
  const g = S.filtro.sola === 'duda' && dudas.length ? 'duda' : 'todos', q = normal(S.filtro.revQ || '');
  const vis = (g === 'duda' ? dudas : sola).filter(({ it, d }) => !q || normal([nombreCta(it.cta), it.banco[0].c, it.banco[0].d, d.datos.det, m$(it.banco[0].i), it.banco[0].i].join(' ')).includes(q));
  return `<div class="panel"><div class="panel-pad dep-filtros">${clas ? '<span class="muted small">Escribir el detalle y pasar al siguiente con Enter. Si el nombre del banco está bien, tocar “Está bien”.</span>' : segBtns([['todos', 'Todos', sola.length], ['duda', 'Con el nombre del banco', dudas.length]], g, 'fsola')}<input type="search" id="prop-q" placeholder="Buscar por cuenta, detalle o importe" value="${esc(S.filtro.revQ || '')}"></div>
    <div class="tabla-wrap"><table class="tabla-parejas tabla-prop ${clas ? 'con-ok' : ''}"><thead><tr><th>Fecha</th><th>Cuenta</th><th>Movimiento del banco</th><th class="num">Importe</th><th>Tipo</th><th>Detalle en el archivo</th><th>${clas ? 'Ayuda' : 'De dónde sale'}</th>${clas && puede ? '<th></th>' : ''}</tr></thead><tbody>
    ${vis.map(({ it, d }) => { const m = it.banco[0], t = (m.c + (m.d && !String(m.c).includes(m.d) ? ' · ' + m.d.replace(/^\d{6} - [^·]*·?\s*/, '') : '')).trim().replace(/\s*·$/, ''); return `<tr data-it="${esc(it.id)}"><td class="mono fecha">${fC(m.f)}</td><td class="nw">${esc(nombreCta(it.cta))}</td><td class="prop-mov" title="${esc(t)}"><div>${esc(t)}</div></td><td class="num">${m$(m.i, monedaCta(it.cta))}</td>
      ${puede ? `<td><input data-tipo value="${esc(d.datos.tipo)}" maxlength="8" aria-label="Tipo de operación"></td><td class="prop-det"><input data-det value="${esc(d.datos.det)}" maxlength="160" aria-label="Detalle" autocomplete="off"></td>` : `<td>${esc(d.datos.tipo)}</td><td class="prop-det">${esc(d.datos.det)}</td>`}<td class="prop-mov prop-por" title="${esc(d.por || '')}"><div>${esc(d.por || '')}</div></td>${clas && puede ? `<td class="num"><button class="btn btn-chico" data-bien>${ICO.check}Está bien</button></td>` : ''}</tr>`; }).join('')}
    </tbody></table></div>${vis.length ? '' : '<div class="vacio">No hay movimientos con esa búsqueda.</div>'}</div>`;
}
function conectarSola(el, sola) {
  const por = new Map(sola.map(x => [x.it.id, x]));
  $$('[data-fsola]', el).forEach(b => b.onclick = () => { S.filtro.sola = b.dataset.fsola; vRevisar(el); });
  $$('tr[data-it]', el).forEach(tr => {
    const id = tr.dataset.it, det = $('[data-det]', tr), tipo = $('[data-tipo]', tr); if (!det) return;
    // la corrección se guarda al salir del campo, sin redibujar la tabla
    const guardar = () => { const o = por.get(id).d.datos, d = det.value.trim(), t = tipo.value.trim(); if (d.length < 3) { det.value = o.det; return; } if (d === o.det && t === o.tipo && !decMano(id)) return; decidir(id, { accion: 'renglon', det: d, tipo: t, nota: '' }, 'Detalle corregido', true); };
    det.onchange = tipo.onchange = guardar;
    const bien = $('[data-bien]', tr); if (bien) bien.onclick = () => { decidir(id, { accion: 'renglon', det: det.value.trim() || por.get(id).d.datos.det, tipo: tipo.value.trim(), nota: '' }, 'Clasificado'); };
    det.onfocus = () => sugerirDet(det, por.get(id).it.cta, por.get(id).d.ops);
    det.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); cerrarSug(); const n = tr.nextElementSibling && $('[data-det]', tr.nextElementSibling); if (n) n.focus(); else det.blur(); } };
  });
  const q = $('#prop-q'); if (q) q.oninput = () => { S.filtro.revQ = q.value; const p = q.selectionStart; vRevisar(el); const n = $('#prop-q'); n.focus(); n.setSelectionRange(p, p); };
}
// Descripciones ya usadas en el archivo, mientras se escribe el detalle
function cerrarSug() { $('#sug-det')?.remove(); window.removeEventListener('scroll', cerrarSug, true); }
function sugerirDet(inp, cta, ops) {
  const op = detallesDe(cta);
  const pintar = (alEntrar) => {
    cerrarSug(); const t = normal(inp.value.trim()); if (document.activeElement !== inp || (t.length < 2 && !ops)) return;
    const l = ops && (alEntrar === true || t.length < 2) ? ops.map(o => ({ v: o, t: o, s: 'Usado antes' })) : op.filter(o => normal(o.t).includes(t) && normal(o.t) !== t).slice(0, 7); if (!l.length) return;
    const d = document.createElement('div'); d.id = 'sug-det'; d.className = 'combo-pan'; const r = inp.getBoundingClientRect();
    d.style.cssText = `position:fixed;z-index:900;left:${r.left}px;top:${r.bottom + 4}px;width:${Math.max(r.width, 280)}px;right:auto`;
    d.innerHTML = l.map((o, i) => `<button type="button" data-i="${i}"><span>${esc(o.t)}</span><small>${esc(o.s || '')}</small></button>`).join('');
    document.body.appendChild(d);
    if (r.bottom + d.offsetHeight + 8 > innerHeight) d.style.top = `${r.top - d.offsetHeight - 4}px`;
    $$('button', d).forEach(b => b.onmousedown = (e) => { e.preventDefault(); inp.value = l[Number(b.dataset.i)].v; inp.dispatchEvent(new Event('input', { bubbles: true })); cerrarSug(); });
    window.addEventListener('scroll', cerrarSug, true);
  };
  if (ops) pintar(true);
  inp.addEventListener('input', pintar); inp.onblur = () => { inp.removeEventListener('input', pintar); cerrarSug(); };
}

// ---------------------------------------------------------------------------
//  Detalle de cuenta
// ---------------------------------------------------------------------------
function vCuenta(el, id) {
  if (!S.sem) return sinSemana(el);
  const cfg = CUENTAS.find(c => c.id === id); if (!cfg) { location.hash = '#/cuentas'; return; }
  const c = ctaDatos(id) || { sinExtracto: true, grupos: [], pares: [], revisar: [] };
  const e = estadoCta(id), k = controlSaldo(id), mon = cfg.moneda;
  const tab = S.tab.cta || 'grupos';
  const pend = pendientesDe(id);
  let control = '';
  if (k) control = `<div class="kpis">
      ${kpi(`Saldo del extracto al ${fC(hastaCta(id))}`, m$(k.banco, mon), 'Lo que dice el banco', { clase: 'pista' })}
      ${k.pend ? kpi('Cheques sin debitar', m$(k.pend, mon), 'Emitidos que el banco todavía no debitó', { href: '#/cheques' }) : ''}
      ${kpi('Saldo del archivo', k.archivo === null ? '—' : m$(k.archivo, mon), k.modo === 'cerrado' ? `“Saldo ok” del ${fC(hastaCta(id))}` : k.modo === 'abierto' ? k.origen : `Falta el “Saldo ok” del ${fC(k.falta)}`)}
      ${kpi('Diferencia', k.dif === null ? '—' : m$(k.dif, mon), k.dif === null ? 'No se puede controlar el saldo' : (Math.abs(k.dif) < 0.01 ? (k.pend ? 'Extracto − cheques = archivo' : 'Saldo igual al extracto') : (k.inicial && Math.abs(k.dif - k.inicial) < 0.01 ? 'Ya venía de antes: la semana cierra' : 'Hay que encontrarla')), { clase: k.dif === null ? '' : (Math.abs(k.dif) < 0.01 ? 'ok' : 'alerta') })}
    </div>`;
  const tabs = [['grupos', 'Agrupados', c.grupos.length], ['pares', 'Con su renglón', c.pares.length], ['revisar', 'Para revisar', pend.length]];
  let cuerpo;
  if (c.sinExtracto) cuerpo = `<div class="vacio"><span class="grande">Falta el extracto</span>${puedeConciliar() ? 'Subilo en “Extractos de la semana”.' : ''}</div>`;
  else if (!c.movs) cuerpo = '<div class="vacio"><span class="grande">Sin movimientos</span>La cuenta no tuvo movimientos en la semana.</div>';
  else if (tab === 'grupos') cuerpo = c.grupos.length ? `<div class="tabla-wrap"><table><thead><tr><th>Renglón del archivo</th><th class="num">Movimientos</th><th class="num">Débito</th><th class="num">Crédito</th><th>Conceptos</th></tr></thead><tbody>
      ${c.grupos.map(g => `<tr><td class="nw"><b>${esc(g.renglon)}</b></td><td class="num">${ent(g.n)}</td><td class="num">${g.deb ? m$(g.deb, mon) : '—'}</td><td class="num">${g.cred ? m$(g.cred, mon) : '—'}</td><td>${celda(g.cats.join(', '))}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="vacio">No hubo conceptos para agrupar.</div>';
  else if (tab === 'pares') {
    const COMO = { importe: '<span class="badge b-ok">Importe</span>', cheque: '<span class="badge b-acc">N.º cheque</span>', mp06: '<span class="badge b-acc">Con 0,6 %</span>', anula: '<span class="badge b-aviso">Se anulan</span>' };
    cuerpo = `<div class="tabla-wrap tabla-scroll"><table><thead><tr><th>Fecha</th><th>Movimiento del banco</th><th class="num">Importe</th><th>Renglón del archivo</th><th>Cruce</th></tr></thead><tbody>
      ${c.pares.map(p => `<tr><td class="mono fecha">${fF(p.f)}</td><td>${celda(p.c, 'class="celda-txt mono"')}</td><td class="num">${m$(p.i, mon)}</td><td>${celda((p.tipo && p.tipo !== '-' ? p.tipo + ' · ' : '') + p.det)}</td><td>${COMO[p.como] || ''}</td></tr>`).join('')}</tbody></table></div>`;
  } else cuerpo = pend.length ? `<div class="panel-pad">${pend.map(it => tarjetaRev({ ...it, cta: id })).join('')}</div>` : '<div class="vacio"><span class="grande">Nada para revisar</span>Todos los movimientos de la cuenta tienen su renglón.</div>';
  el.innerHTML = `<div class="encabezado"><div><h1>${esc(cfg.nombre)}</h1><p>${esc(cfg.banco)} · ${mon === 'USD' ? 'dólares' : 'pesos'} · conciliada del ${fF(c.desde || S.sem.semana.desde)} al ${fF(hastaCta(id))}${c.hasta ? ' (hasta donde llega el extracto)' : ''}${c.archivo ? ' · ' + esc(c.archivo) : ''}</p></div>
      <div class="acciones">${BADGE[e]}<a class="btn" href="#/archivo">${ICO.doc}Archivo de tesorería</a></div></div>
    ${control}
    <div class="panel"><div class="tabs">${tabs.map(t => `<button type="button" data-tab="${t[0]}" class="${t[0] === tab ? 'activo' : ''}">${t[1]} · ${t[2]}</button>`).join('')}</div>${cuerpo}</div>`;
  $$('[data-tab]', el).forEach(b => b.onclick = () => { S.tab.cta = b.dataset.tab; vCuenta(el, id); });
  conectarRev(el);
}

// ---------------------------------------------------------------------------
//  Cheques
// ---------------------------------------------------------------------------
function chequeVencido(c) { return c.vencido || (c.f && window.Motor.diasEntre(c.f, hoyISO()) > 30); }
function vCheques(el) {
  if (!S.sem) return sinSemana(el);
  const g = G();
  const pend = g.cheques?.pendientes || [], fut = g.cheques?.futuros || [];
  const adeb = pend.filter(c => !chequeVencido(c)), venc = pend.filter(chequeVencido);
  const car = (g.cartera || []).slice().sort((a, b) => a.venc.localeCompare(b.venc));
  const sum = (l) => l.reduce((a, c) => a + c.imp, 0);
  const lim = window.Motor.sumarDias(hoyISO(), 30);
  const car30 = car.filter(c => c.venc <= lim);
  const tab = S.tab.ch || 'emitidos';
  const k = controlSaldo('galicia');
  const filaCh = (c, est) => `<tr><td class="mono fecha">${fF(c.f)}</td><td class="mono">${esc(c.nro)}</td><td>${celda(c.benef)}</td><td class="num">${m$(c.imp)}</td><td>${est}</td></tr>`;
  let cuerpo;
  if (tab === 'emitidos') cuerpo = (adeb.length + fut.length) ? `<div class="tabla-wrap tabla-scroll"><table><thead><tr><th>Fecha de pago</th><th>N.º</th><th>Beneficiario</th><th class="num">Importe</th><th>Estado</th></tr></thead><tbody>
      ${adeb.map(c => filaCh(c, '<span class="badge b-warn">A debitar</span>')).join('')}${fut.map(c => filaCh(c, '<span class="badge b-aviso">Por vencer</span>')).join('')}</tbody></table></div>` : '<div class="vacio">No hay cheques emitidos sin debitar.</div>';
  else if (tab === 'vencidos') cuerpo = venc.length ? `<div class="panel-pad small muted" style="border-bottom:1px solid var(--line)">Pasaron más de 30 días desde la fecha de pago: ya no se pueden presentar al cobro y no se cuentan en el cashflow. Hay que anularlos y volver a dejar la deuda con el proveedor, o darla de baja si se pagó por otro medio.</div>
      <div class="tabla-wrap"><table><thead><tr><th>Fecha de pago</th><th>N.º</th><th>Beneficiario</th><th class="num">Importe</th><th>Estado</th></tr></thead><tbody>${venc.map(c => filaCh(c, '<span class="badge b-error_shares">Vencido</span>')).join('')}</tbody></table></div>` : '<div class="vacio">No hay cheques vencidos sin cobrar.</div>';
  else cuerpo = car.length ? `<div class="tabla-wrap tabla-scroll"><table><thead><tr><th>Vencimiento</th><th>N.º</th><th>Banco</th><th>Cliente</th><th class="num">Importe</th></tr></thead><tbody>${car.map(c => `<tr><td class="mono fecha">${fF(c.venc)}</td><td class="mono">${esc(c.nro)}</td><td>${celda(c.banco)}</td><td>${celda(c.cliente)}</td><td class="num">${m$(c.imp)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="vacio">No se subió el listado de cheques en cartera.</div>';
  el.innerHTML = `<div class="encabezado"><div><h1>Cheques</h1><p>Los cheques emitidos no bajan el saldo hasta que el banco los debita: mientras tanto quedan acá y en el cashflow. Cuando aparece el débito en el extracto se concilian solos, por número e importe.</p></div></div>
    <div class="kpis">
      ${kpi('A debitar en cualquier momento', m0(sum(adeb)), `${adeb.length} cheques con fecha de pago cumplida`, { clase: 'pista' })}
      ${kpi('Por vencer', m0(sum(fut)), fut.length ? `${fut.length} cheques hasta el ${fF(fut.map(c => c.f).sort().pop())}` : 'Ninguno')}
      ${kpi('Vencidos sin cobrar', m0(sum(venc)), `${venc.length} cheques para anular`, { clase: venc.length ? 'alerta' : '' })}
      ${kpi('En cartera a 30 días', m0(sum(car30)), `${car30.length} cheques de terceros para depositar`)}
    </div>
    ${k ? `<div class="panel panel-pad" style="margin-bottom:16px"><div class="cuadre-ch">
      <div><span class="muted small">Saldo del extracto Galicia $</span><b>${m$(k.banco)}</b></div><span class="op">−</span>
      <div><span class="muted small">Cheques emitidos sin debitar al ${fC(hastaCta('galicia'))}</span><b>${m$(k.pend)}</b></div><span class="op">=</span>
      <div><span class="muted small">Saldo del archivo de tesorería</span><b>${k.archivo === null ? '—' : m$(k.archivo)}</b></div>
      ${k.dif === null ? '' : Math.abs(k.dif) < 0.01 ? '<span class="badge b-ok">Cuadra al centavo</span>' : `<span class="badge b-error_shares">Diferencia ${m$(k.dif)}</span>`}</div></div>` : ''}
    <div class="panel"><div class="tabs">${[['emitidos', 'Emitidos sin debitar', adeb.length + fut.length], ['vencidos', 'Vencidos sin cobrar', venc.length], ['cartera', 'En cartera', car.length]].map(t => `<button type="button" data-tch="${t[0]}" class="${t[0] === tab ? 'activo' : ''}">${t[1]} · ${t[2]}</button>`).join('')}</div>${cuerpo}</div>`;
  $$('[data-tch]', el).forEach(b => b.onclick = () => { S.tab.ch = b.dataset.tch; vCheques(el); });
}

// ---------------------------------------------------------------------------
//  Cobranzas y pagos (y la lista de recibos por hacer)
// ---------------------------------------------------------------------------
function vCobranzas(el) {
  if (!S.sem) return sinSemana(el);
  const g = G();
  const cob = g.cobranzas || [], pag = g.pagos || [];
  const esCob = esRecibos() || (S.tab.cob || 'cob') === 'cob';
  const sinR = cob.filter(x => !x.recibo), sinOP = pag.filter(x => !x.op);
  const f = esRecibos() ? (S.filtro.cob || 'sin') : (S.filtro.cob || 'todas');
  const lista = esCob ? cob : pag;
  const filtrada = f === 'sin' ? lista.filter(x => !(esCob ? x.recibo : x.op) && !(esCob && dec('rec:' + x.id))) : lista;
  const puede = esRecibos() || puedeConciliar();
  el.innerHTML = `<div class="encabezado"><div><h1>${esRecibos() ? 'Recibos por hacer' : 'Cobranzas y pagos'}</h1><p>${esRecibos() ? 'Cobros que entraron al banco y todavía no tienen recibo en el sistema. Al hacer el recibo, marcalo como hecho.' : 'Cada cobro marcado con R se cruza con los recibos emitidos y cada pago con OP con las órdenes de pago del sistema, por importe.'}</p></div></div>
    <div class="kpis">
      ${esRecibos() ? '' : kpi('Cobranzas con recibo', `${cob.length - sinR.length} de ${cob.length}`, 'Letra R en el archivo', { clase: 'pista' })}
      ${kpi('Recibos por hacer', sinRecibo().length, m$(sinRecibo().reduce((a, x) => a + (x.moneda === 'ARS' ? x.imp : 0), 0)), { clase: sinRecibo().length ? 'alerta' : 'ok' })}
      ${esRecibos() ? '' : kpi('Pagos con orden de pago', `${pag.length - sinOP.length} de ${pag.length}`, 'OP en el archivo')}
      ${esRecibos() ? '' : kpi('Pagos sin orden de pago', sinOP.length, m$(sinOP.reduce((a, x) => a + (x.moneda === 'ARS' ? x.imp : 0), 0)))}
    </div>
    <div class="panel">${esRecibos() ? '' : `<div class="tabs"><button type="button" data-tcob="cob" class="${esCob ? 'activo' : ''}">Cobranzas · ${cob.length}</button><button type="button" data-tcob="pag" class="${!esCob ? 'activo' : ''}">Pagos · ${pag.length}</button></div>`}
      <div class="panel-pad" style="padding-bottom:0">${segBtns([['todas', 'Todas'], ['sin', esCob ? 'Sin recibo' : 'Sin orden de pago', esCob ? sinRecibo().length : sinOP.length]], f, 'fcob')}</div>
      ${filtrada.length ? `<div class="tabla-wrap tabla-scroll"><table><thead><tr><th>Fecha</th><th>Cuenta</th><th>${esCob ? 'Cliente' : 'Proveedor'}</th><th class="num">Importe</th><th>${esCob ? 'Recibo' : 'Orden de pago'}</th>${esCob && puede ? '<th></th>' : ''}</tr></thead><tbody>
        ${filtrada.map(x => { const comp = esCob ? x.recibo : x.op; const hecho = esCob && !comp && dec('rec:' + x.id);
          return `<tr><td class="mono fecha">${fF(x.f)}</td><td class="nw">${esc(nombreCta(x.cuenta))}</td><td>${celda(esCob ? x.cliente : x.prov)}</td><td class="num">${m$(x.imp, x.moneda)}</td>
            <td>${comp ? `<span class="badge b-ok">${esCob ? 'R' : 'OP'} ${esc(comp)}</span>` : hecho ? `<span class="badge b-ok">Hecho</span>` : `<span class="badge b-warn">${esCob ? 'Falta recibo' : 'Falta OP'}</span>`}</td>
            ${esCob && puede ? `<td class="num">${!comp ? (hecho ? `<button class="btn btn-ghost btn-chico" data-rec="${esc(x.id)}" data-v="0">${ICO.x}Deshacer</button>` : `<button class="btn btn-chico" data-rec="${esc(x.id)}" data-v="1">${ICO.check}Recibo hecho</button>`) : ''}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>`
        : `<div class="vacio"><span class="grande">${f === 'sin' ? 'Todo al día' : 'Sin movimientos'}</span>${f === 'sin' ? (esCob ? 'No hay cobros sin recibo.' : 'No hay pagos sin orden de pago.') : ''}</div>`}</div>`;
  $$('[data-tcob]', el).forEach(b => b.onclick = () => { S.tab.cob = b.dataset.tcob; vCobranzas(el); });
  $$('[data-fcob]', el).forEach(b => b.onclick = () => { S.filtro.cob = b.dataset.fcob; vCobranzas(el); });
  $$('[data-rec]', el).forEach(b => b.onclick = () => decidir('rec:' + b.dataset.rec, b.dataset.v === '1' ? { hecho: true } : null, b.dataset.v === '1' ? 'Marcado como hecho' : 'Deshecho'));
}

// ---------------------------------------------------------------------------
//  Depósitos en efectivo: lo que entró al banco contra lo que salió de la caja fuerte de cada local (Shares)
// ---------------------------------------------------------------------------
const CF = { clave: '', datos: null, trayendo: false, aviso: null };
const claveCF = () => S.sem ? `/api/caja-fuerte?desde=${S.sem.semana.desde}&hasta=${S.sem.semana.hasta}` : '';
const cfDatos = () => (CF.clave === claveCF() ? CF.datos : null);
async function cargarCF() {
  const k = claveCF(); if (!k || esRecibos()) return null;
  if (CF.clave !== k) { CF.clave = k; CF.datos = null; CF.aviso = null; }
  if (!CF.datos) { const d = await api(k, { alCambiar: (n) => { if (CF.clave === k && !CF.trayendo) CF.datos = n; } }); if (CF.clave === k) CF.datos = d; }
  return cfDatos();
}
// Pide a Shares lo que falta, de a pocos locales, por detrás
async function traerCF(alAvanzar) {
  const k = claveCF();
  if (!k || CF.trayendo || !puedeConciliar() || S.sem.semana.id < 0) return;
  if (!(await cargarCF()) || CF.datos.aviso || !CF.datos.faltan) return;
  CF.trayendo = true; CF.aviso = null;
  try {
    while (CF.clave === k && CF.datos.faltan) {
      const antes = CF.datos.faltan;
      const d = await apiRed(k.replace('?', '/traer?'), { method: 'POST' });
      if (CF.clave !== k) break;
      CF.datos = d; rapidaGuardar(rapidaClave(k), d);
      if (alAvanzar) alAvanzar();
      if (d.aviso || d.faltan >= antes) { CF.aviso = d.aviso || 'Shares no respondió por algunos locales. Se puede reintentar.'; break; }
    }
  } catch (e) { CF.aviso = e.message; }
  finally { CF.trayendo = false; if (alAvanzar) alAvanzar(); }
}
const RE_DEP_BANCO = { test: (t) => window.Motor.RE_DEP_BANCO.test(String(t).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()) };
// Depósitos de la semana: los renglones del archivo y los del banco que todavía no tienen renglón
function depositosSemana() {
  const out = [];
  for (const c of CUENTAS) {
    if (c.moneda !== 'ARS') continue;
    const d = ctaDatos(c.id); if (!d) continue;
    for (const x of (d.copiar?.filas || [])) { const imp = r2((x.deb || 0) - (x.cred || 0)); if (imp > 0 && window.Motor.RE_DEP.test(x.det)) out.push({ id: `${c.id}:r${x.r}`, cuenta: c.id, f: x.f, imp, det: x.det, nombre: window.Motor.nombreDep(x.det) }); }
    for (const it of (d.revisar || [])) { const b = it.banco[0]; if (it.tipo === 'sin_renglon' && b && b.i > 0 && RE_DEP_BANCO.test(String(b.c).trim())) { const k = decMano(it.id)?.datos; out.push({ id: it.id, item: it.id, cuenta: c.id, f: b.f, imp: b.i, det: k?.det || b.c, nombre: k?.det ? window.Motor.nombreDep(k.det) : '' }); } }
  }
  return out.sort((a, b) => a.f.localeCompare(b.f) || a.cuenta.localeCompare(b.cuenta) || b.imp - a.imp);
}
let cruceMemo = { k: null, v: null };
function cruceDep() {
  const cf = cfDatos(); if (!cf || !S.sem) return null;
  const deps = depositosSemana(), k = JSON.stringify([claveCF(), cf.egresos.length, cf.faltan, deps.map(d => d.id + d.nombre), Object.keys(S.sem.decisiones).filter(x => /^(dep|cf):/.test(x))]);
  if (cruceMemo.k === k) return cruceMemo.v;
  const r = window.Motor.cruzarDepositos(deps, cf.egresos, S.sem.semana.desde);
  const eg = new Map(cf.egresos.map(e => [e.id, e]));
  const lista = deps.map(d => {
    const c = r.cruces[d.id], man = dec('dep:' + d.id)?.datos;
    return { ...d, como: man ? 'manual' : c ? c.como : null, local: man ? man.local : c ? c.local : d.nombre || '', egresos: c ? c.egresos.map(i => eg.get(i)) : [], dif: c?.dif || 0, dudas: r.dudas[d.id] || [], junto: c ? c.junto.length : 1 };
  });
  // lo que salió de la caja dentro de la semana y no aparece en el banco (lo más nuevo puede entrar en la próxima)
  const sobran = r.sobran.filter(e => e.f >= S.sem.semana.desde && e.f <= S.sem.semana.hasta);
  cruceMemo = { k, v: { lista, sobran } };
  return cruceMemo.v;
}
const cruceDe = (id) => { const c = cruceDep(); return c ? c.lista.find(x => x.id === id) || null : null; };
const identificado = (x) => !!(x.como && x.local);
const detDep = (x) => `Deposito en efectivo - ${x.local}`;
const depSinCargar = () => { const c = cruceDep(); return c ? c.lista.filter(x => x.item && identificado(x) && x.como !== 'diferencia' && !dec(x.item)) : []; };
// Renglones "Ver Local" que ya se sabe de qué local son: el nombre pasa al archivo al cerrar la semana
function localesParaArchivo(id) { const c = cruceDep(); return c ? c.lista.filter(x => x.cuenta === id && !x.item && !x.nombre && identificado(x) && /ver local\s*$/i.test(x.det)) : []; }
const COMO_TXT = { igual: 'Mismo importe', partido: 'Un retiro en varios depósitos', junto: 'Varios retiros en un depósito', diferencia: 'Con diferencia', manual: 'Elegido a mano' };
async function vDepositos(el) {
  if (!S.sem) return sinSemana(el);
  const cab = `<div class="encabezado"><div><h1>Depósitos en efectivo</h1><p>Cada depósito que entró al banco se cruza con lo que salió de la caja fuerte de los locales propios, según Shares: así se sabe de qué local es y si el importe es el mismo.</p></div></div>`;
  if (!cfDatos()) {
    el.innerHTML = cab + '<div class="panel"><div class="vacio"><span class="cargando"></span> Buscando los datos de caja fuerte…</div></div>';
    try { await cargarCF(); } catch (e) { el.innerHTML = cab + `<div class="panel"><div class="vacio">${esc(e.message)}</div></div>`; return; }
    if (location.hash !== '#/depositos') return;
  }
  const cf = cfDatos(); if (!cf) return;
  const re = () => { if (location.hash === '#/depositos' && !ocupadoParaRedibujar()) vDepositos(el); };
  if (cf.faltan && !cf.aviso && !CF.aviso && !CF.trayendo) traerCF(re);
  const { lista, sobran } = cruceDep(), ok = lista.filter(identificado), dif = lista.filter(x => x.como === 'diferencia'), sin = lista.filter(x => !identificado(x));
  const vis = new Set(Object.keys(S.sem.decisiones).filter(k => k.startsWith('cf:')).map(k => k.slice(3))), sob = sobran.filter(e => !vis.has(e.id));
  const cargar = depSinCargar(), puede = puedeConciliar() && !S.sem.semana.libro_version, tab = S.tab.dep || 'dep', fil = S.filtro.dep || 'todos', q = normal(S.filtro.depQ || '');
  const pasa = (x, ...t) => !q || normal(t.join(' ') + ' ' + m$(x.imp) + ' ' + x.imp).includes(q);
  const filas = (fil === 'sin' ? sin : fil === 'dif' ? dif : lista).filter(x => pasa(x, x.local, x.det, nombreCta(x.cuenta)));
  const aviso = cf.aviso || CF.aviso;
  el.innerHTML = cab + `
    ${cf.faltan || aviso || cf.errores.length ? `<div class="panel panel-pad small dep-aviso" style="margin-bottom:16px">${CF.trayendo ? '<span class="cargando"></span>' : ICO.alert}<span>${CF.trayendo ? `Consultando Shares: ${ent(cf.locales - cf.faltan)} de ${ent(cf.locales)} locales. Se puede seguir trabajando.` : aviso ? esc(aviso) + (cf.faltan ? ` Faltan ${ent(cf.faltan)} de ${ent(cf.locales)} locales.` : '') : cf.faltan ? `Faltan consultar ${ent(cf.faltan)} de ${ent(cf.locales)} locales.` : `Shares no entregó los datos de: ${esc(cf.errores.join(', '))}.`}</span>${!CF.trayendo && cf.faltan && puedeConciliar() ? `<button class="btn btn-chico" id="dep-re">${ICO.refresh}Reintentar</button>` : ''}</div>` : ''}
    <div class="kpis">
      ${kpi('Depósitos identificados', `${ent(ok.length)} de ${ent(lista.length)}`, m$(ok.reduce((a, x) => a + x.imp, 0)), { clase: 'pista' })}
      ${kpi('Sin identificar', ent(sin.length), m$(sin.reduce((a, x) => a + x.imp, 0)), { clase: sin.length ? 'alerta' : 'ok' })}
      ${kpi('Con diferencia', ent(dif.length), dif.length ? 'El local coincide, el importe no' : 'Todos los importes coinciden')}
      ${kpi('Salió de la caja y no entró', ent(sob.length), sob.length ? m$(sob.reduce((a, x) => a + x.imp, 0)) : 'Todo llegó al banco', { clase: sob.length ? 'alerta' : 'ok' })}
    </div>
    ${puede && cargar.length ? `<div class="panel panel-pad dep-carga" style="margin-bottom:16px"><span><b>${ent(cargar.length)} depósitos del banco todavía no tienen renglón en el archivo</b> y ya se sabe de qué local son.</span><button class="btn btn-acento" id="dep-cargar">${ICO.check}Cargar los ${ent(cargar.length)} renglones</button></div>` : ''}
    <div class="panel"><div class="tabs"><button type="button" data-tdep="dep" class="${tab === 'dep' ? 'activo' : ''}">Depósitos · ${ent(lista.length)}</button><button type="button" data-tdep="cf" class="${tab === 'cf' ? 'activo' : ''}">Salió y no entró · ${ent(sob.length)}</button></div>
      <div class="panel-pad dep-filtros">${tab === 'dep' ? segBtns([['todos', 'Todos'], ['sin', 'Sin identificar', sin.length], ['dif', 'Con diferencia', dif.length]], fil, 'fdep') : '<span class="muted small">Retiros para depositar de esta semana que no aparecen en ningún banco. Los últimos pueden entrar la semana que viene.</span>'}<input type="search" id="dep-q" placeholder="Buscar por local, cuenta o importe" value="${esc(S.filtro.depQ || '')}"></div>
      ${tab === 'dep' ? (filas.length ? `<div class="tabla-wrap"><table class="tabla-parejas"><thead><tr><th>Fecha</th><th>Cuenta</th><th>Local</th><th class="num">Depósito</th><th class="num">Caja fuerte</th><th>Salió</th><th>Resultado</th>${puede ? '<th></th>' : ''}</tr></thead><tbody>${filas.map(x => {
        const tot = x.egresos.reduce((a, e) => a + e.imp, 0);
        return `<tr><td class="mono fecha">${fF(x.f)}</td><td class="nw">${esc(nombreCta(x.cuenta))}</td><td>${x.local ? `<b>${celda(x.local)}</b>` : `<span class="muted">${x.dudas.length ? celda('Puede ser: ' + x.dudas.join(' o ')) : 'Sin identificar'}</span>`}</td><td class="num">${m$(x.imp)}</td><td class="num ${x.como === 'diferencia' ? 'txt-neg' : ''}">${x.egresos.length ? m$(tot) : ''}</td><td class="mono">${x.egresos.length ? fC(x.egresos[0].f) : ''}</td>
          <td>${x.como === 'diferencia' ? `<span class="badge b-warn">${x.dif > 0 ? 'Sobran' : 'Faltan'} ${m0(Math.abs(x.dif))}</span>` : x.como ? `<span class="badge b-ok" title="${COMO_TXT[x.como]}">${x.como === 'partido' ? `En ${x.junto} depósitos` : x.como === 'junto' ? `${x.egresos.length} retiros` : x.como === 'manual' ? 'A mano' : 'Coincide'}</span>` : x.local ? '<span class="badge b-aviso">Sin caja fuerte</span>' : '<span class="badge b-warn">Falta el local</span>'}</td>
          ${puede ? `<td class="num">${x.como === 'manual' ? `<button class="btn btn-ghost btn-chico" data-dquitar="${esc(x.id)}">${ICO.x}Deshacer</button>` : !x.como && !x.nombre ? `<button class="btn btn-chico" data-dlocal="${esc(x.id)}">${ICO.check}Elegir local</button>` : ''}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>` : '<div class="vacio">No hay depósitos para mostrar.</div>')
      : (sob.filter(e => pasa(e, e.local, e.det)).length ? `<div class="tabla-wrap"><table class="tabla-parejas"><thead><tr><th>Fecha</th><th>Local</th><th>Detalle en Shares</th><th class="num">Importe</th>${puede ? '<th></th>' : ''}</tr></thead><tbody>${sob.filter(e => pasa(e, e.local, e.det)).map(e => `<tr><td class="mono fecha">${fF(e.f)}</td><td class="nw"><b>${esc(e.local)}</b></td><td>${celda(e.det)}</td><td class="num">${m$(e.imp)}</td>${puede ? `<td class="num"><button class="btn btn-chico" data-dvisto="${esc(e.id)}">${ICO.check}Revisado</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="vacio"><span class="grande">Todo llegó al banco</span>No hay retiros para depositar sin su depósito.</div>')}</div>`;
  const rd = $('#dep-re'); if (rd) rd.onclick = () => { CF.aviso = null; CF.datos.aviso = null; traerCF(re); vDepositos(el); };
  $$('[data-tdep]', el).forEach(b => b.onclick = () => { S.tab.dep = b.dataset.tdep; vDepositos(el); });
  $$('[data-fdep]', el).forEach(b => b.onclick = () => { S.filtro.dep = b.dataset.fdep; vDepositos(el); });
  const iq = $('#dep-q'); iq.oninput = () => { S.filtro.depQ = iq.value; const p = iq.selectionStart; vDepositos(el).then(() => { const n = $('#dep-q'); n.focus(); n.setSelectionRange(p, p); }); };
  $$('[data-dquitar]', el).forEach(b => b.onclick = () => decidir('dep:' + b.dataset.dquitar, null, 'Deshecho'));
  $$('[data-dvisto]', el).forEach(b => b.onclick = () => decidir('cf:' + b.dataset.dvisto, { visto: true }, 'Revisado'));
  $$('[data-dlocal]', el).forEach(b => b.onclick = () => elegirLocal(lista.find(x => x.id === b.dataset.dlocal)));
  const bc = $('#dep-cargar'); if (bc) bc.onclick = () => cargarDepositos(cargar);
}
function elegirLocal(x) {
  const nombres = (cfDatos()?.nombres || []);
  modal(`<h2 style="margin-bottom:6px">¿De qué local es?</h2><p class="muted" style="margin:0 0 12px">${esc(nombreCta(x.cuenta))} · ${fF(x.f)} · <b>${m$(x.imp)}</b>${x.dudas.length ? `. Con ese importe salió plata de: ${esc(x.dudas.join(', '))}.` : ''}</p>
    <div class="campo"><label for="d-loc-t">Local</label>${comboHtml('d-loc', '', '', 'Escribí o elegí', 60)}</div>
    <div class="acciones" style="justify-content:flex-end;margin-top:120px"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.check}Guardar</button></div>`, {
    foco: false,
    alMontar: (m, cerrar) => {
      conectarCombo(m, 'd-loc', () => [...x.dudas.map(n => ({ v: n, t: n, s: 'Mismo importe' })), ...nombres.filter(n => !x.dudas.includes(n)).map(n => ({ v: n, t: n }))], { libre: true });
      $('[data-no]', m).onclick = cerrar;
      $('[data-si]', m).onclick = () => { let l = $('#d-loc', m).value.trim(); const par = nombres.filter(n => normal(n).includes(normal(l))), igual = nombres.find(n => normal(n) === normal(l)); if (igual) l = igual; else if (l && par.length === 1) l = par[0]; else if (l && par.length) { toast('Hay más de un local con ese nombre: elegí uno de la lista.', true); return; } if (l.length < 2) { toast('Elegí el local.', true); return; } cerrar(); decidir('dep:' + x.id, { local: l }, 'Local guardado'); };
    },
  });
}
const cargarDepositos = (l) => cargarRenglones(l.map(x => [x.item, { accion: 'renglon', det: detDep(x), tipo: '', nota: '' }]));
// Carga varios renglones de una vez: se ve al instante y se guarda por detrás, todo junto
async function cargarRenglones(cambios) {
  if (!cambios.length) return;
  const sem = S.sem, at = new Date().toISOString(), antes = cambios.map(([k]) => [k, sem.decisiones[k]]);
  for (const [k, datos] of cambios) sem.decisiones[k] = { datos, por: S.user.email, at };
  guardarSemanaLocal(); toast(cambios.length === 1 ? 'Renglón cargado' : `${ent(cambios.length)} renglones cargados`); redibujar();
  try { await api(`/api/semana/${sem.semana.id}/decisiones`, { method: 'POST', body: { items: cambios.map(([item, datos]) => ({ item, datos })) } }); }
  catch (e) {
    for (const [k, v] of antes) { if (v) sem.decisiones[k] = v; else delete sem.decisiones[k]; }
    if (S.sem === sem) { guardarSemanaLocal(); redibujar(); }
    toast('No se guardaron los renglones: ' + e.message, true);
  }
}

// ---------------------------------------------------------------------------
//  Calendario propio para los campos de fecha (el del navegador no respeta la letra ni los colores del sistema).
//  En la compu reemplaza al nativo; en el celular se deja el del teléfono, que es más cómodo.
// ---------------------------------------------------------------------------
const CAL_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function cerrarCalendario() { $('#cal-pop')?.remove(); document.removeEventListener('mousedown', calFuera, true); window.removeEventListener('scroll', cerrarCalendario, true); window.removeEventListener('resize', cerrarCalendario); }
function calFuera(e) { if (!e.target.closest('#cal-pop') && !e.target.closest('input[type="date"]')) cerrarCalendario(); }
function abrirCalendario(inp) {
  cerrarCalendario();
  const hoy = new Date().toLocaleDateString('sv-SE');
  const sel = /^\d{4}-\d{2}-\d{2}$/.test(inp.value) ? inp.value : '';
  let ver = new Date((sel || hoy).slice(0, 7) + '-01T12:00:00');
  const pop = document.createElement('div');
  pop.id = 'cal-pop'; pop.className = 'cal-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Elegir fecha');
  document.body.appendChild(pop);
  const fuera = (iso) => (inp.min && iso < inp.min) || (inp.max && iso > inp.max);
  const elegir = (iso) => { inp.value = iso; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); cerrarCalendario(); inp.focus(); };
  const pintar = () => {
    const y = ver.getFullYear(), m = ver.getMonth();
    const ini = new Date(y, m, 1, 12), corr = (ini.getDay() + 6) % 7;   // la semana empieza el lunes
    const dias = [];
    for (let i = 0; i < 42; i++) { const d = new Date(y, m, 1 - corr + i, 12); dias.push(d); }
    pop.innerHTML = `<div class="cal-cab"><button type="button" class="cal-nav" data-n="-1" aria-label="Mes anterior">‹</button><b>${CAL_MESES[m]} ${y}</b><button type="button" class="cal-nav" data-n="1" aria-label="Mes siguiente">›</button></div>
      <div class="cal-sem">${['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'].map(d => `<span>${d}</span>`).join('')}</div>
      <div class="cal-dias">${dias.map(d => { const iso = d.toLocaleDateString('sv-SE'); return `<button type="button" data-d="${iso}" class="${d.getMonth() !== m ? 'otro' : ''} ${iso === hoy ? 'hoy' : ''} ${iso === sel ? 'sel' : ''}" ${fuera(iso) ? 'disabled' : ''}>${d.getDate()}</button>`; }).join('')}</div>
      <div class="cal-pie"><button type="button" class="btn-link" data-hoy ${fuera(hoy) ? 'disabled' : ''}>Hoy</button>${inp.required ? '' : '<button type="button" class="btn-link muted" data-borrar>Borrar</button>'}</div>`;
    $$('.cal-nav', pop).forEach(b => b.onclick = () => { ver = new Date(ver.getFullYear(), ver.getMonth() + Number(b.dataset.n), 1, 12); pintar(); });
    $$('[data-d]', pop).forEach(b => b.onclick = () => elegir(b.dataset.d));
    const bh = $('[data-hoy]', pop); if (bh) bh.onclick = () => elegir(hoy);
    const bb = $('[data-borrar]', pop); if (bb) bb.onclick = () => elegir('');
  };
  pintar();
  const r = inp.getBoundingClientRect(), alto = pop.offsetHeight, ancho = pop.offsetWidth;
  const arriba = r.bottom + alto + 8 > window.innerHeight && r.top - alto - 8 > 0;
  pop.style.top = `${arriba ? r.top - alto - 6 : r.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8))}px`;
  setTimeout(() => { document.addEventListener('mousedown', calFuera, true); window.addEventListener('scroll', cerrarCalendario, true); window.addEventListener('resize', cerrarCalendario); }, 0);
}
const CAL_PROPIO = window.matchMedia?.('(pointer: fine)').matches;
document.addEventListener('click', (e) => {
  if (!CAL_PROPIO) return;
  const inp = e.target.closest?.('input[type="date"]');
  if (!inp || inp.disabled || inp.readOnly) return;
  e.preventDefault();
  if ($('#cal-pop')) cerrarCalendario(); else abrirCalendario(inp);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#cal-pop')) { cerrarCalendario(); return; }
  if (CAL_PROPIO && e.target.matches?.('input[type="date"]') && (e.key === 'F4' || (e.altKey && e.key === 'ArrowDown'))) { e.preventDefault(); abrirCalendario(e.target); }
}, true);

// ---------------------------------------------------------------------------
//  Archivo de tesorería: vive en la app. Se arma desde la última versión guardada
//  + los movimientos cargados + lo que agrega cada semana cerrada (libro.js + ExcelJS).
// ---------------------------------------------------------------------------
const fmtFormula = (f) => /[A-Za-z]/.test(String(f).replace(/^=/, '')) ? String(f) : String(f).replace(/(\d)\.(\d)/g, '$1,$2');
const LB = { info: null, bytes: new Map() };
const hojaDe = (id) => (CUENTAS.find(c => c.id === id) || {}).hoja || id;
async function cargarLibro() {
  LB.info = await api('/api/libro', { alCambiar: (d) => { LB.info = d; } });
  return LB.info;
}
const movsPendientes = () => ((LB.info && LB.info.movimientos) || []).filter(x => x.estado === 'pendiente');
function cargarScript(src) {
  return new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('No se pudo cargar ' + src + '. Revisá la conexión.')); document.head.appendChild(s); });
}
async function exceljsListo() { if (!window.ExcelJS) await cargarScript('exceljs.min.js?v=4.4.0'); }
async function bytesVersion(id) {
  if (LB.bytes.has(id)) return LB.bytes.get(id);
  const url = `${API}/api/libro/${id}/archivo`;
  let buf = null;
  try { const c = await caches.open('conc-libro'); const r = await c.match(url); if (r) buf = new Uint8Array(await r.arrayBuffer()); } catch (e) { /* sin cache */ }
  if (!buf) {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'No se pudo bajar el archivo de tesorería.'); }
    buf = new Uint8Array(await res.arrayBuffer());
    try { const c = await caches.open('conc-libro'); await c.put(url, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch (e) { /* sin cache */ }
  }
  LB.bytes.clear(); LB.bytes.set(id, buf);
  return buf;
}
const movACambio = (x) => ({ tipo: 'alta', hoja: hojaDe(x.cuenta), f: x.datos.f, tipoOp: x.datos.tipoOp || '', det: x.datos.det, imp: x.datos.imp, formula: x.datos.formula || null, nota: x.datos.nota || '' });
// Arma el archivo: versión guardada + movimientos cargados (hasta el id indicado) + cambios extra
async function armarLibro({ hasta = Infinity, extra = [], corte, todas = false } = {}) {
  const info = LB.info || await cargarLibro();
  if (!info || !info.version) throw new Error('Todavía no se importó el archivo de tesorería.');
  await exceljsListo();
  const wb = await window.Libro.abrir(await bytesVersion(info.version.id));
  const pend = movsPendientes().filter(x => x.id > 0 && x.id <= hasta);
  const informe = window.Libro.aplicar(wb, [...pend.map(movACambio), ...extra], { corte: corte || hoyISO(), todas });
  const buf = await window.Libro.aBuffer(wb);
  return { buf, informe, version: info.version.id, hasta: pend.reduce((a, x) => Math.max(a, x.id), 0), pend: pend.length };
}
function descargar(buf, nombre) {
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const nombreArchivo = (f = hoyISO()) => `Bancos_Franchris2010_SA_${f.split('-').reverse().join('-')}.xlsx`;
const corregidasTxt = (inf) => { const h = Object.entries(inf.hojas || {}).filter(([, x]) => x.rotas); return h.length ? `Se corrigieron ${ent(h.reduce((a, [, x]) => a + x.rotas, 0))} fórmulas de saldo que tomaban el débito y el crédito de otra fila (${h.map(([n]) => n).join(', ')}).` : ''; };

// Lo que la semana conciliada agrega al archivo
function datosCopiar(id) {
  const c = ctaDatos(id); if (!c || !c.copiar) return null;
  const aj = ajustesCuenta(id);
  const cambios = new Map(aj.cambios.map(x => [x.r, x]));
  const filas = c.copiar.filas.map(x => { const ch = cambios.get(x.r); return ch ? { ...x, deb: ch.ahora > 0 ? ch.ahora : 0, cred: ch.ahora < 0 ? -ch.ahora : 0, nota: `Importe original ${m$(ch.antes).replace('−', '')}`, cambio: true } : x; });
  for (const n of aj.nuevos) filas.push({ f: n.f, tipo: n.tipo, det: n.det, deb: n.imp > 0 ? n.imp : 0, cred: n.imp < 0 ? -n.imp : 0, nota: n.nota, nuevo: true });
  filas.sort((a, b) => a.f.localeCompare(b.f) || (a.r || 1e9) - (b.r || 1e9));
  const terminos = {};
  for (const g of c.grupos || []) { const k = g.mes + '|' + g.renglon; terminos[k] = terminos[k] || { deb: 0, cred: 0 }; terminos[k].deb += g.deb; terminos[k].cred += g.cred; }
  for (const t of aj.terminos) {
    const res = c.copiar.resumen[t.mes] || [];
    const ren = window.Motor.renglonDe(t.cat, res); if (!ren) continue;
    const k = t.mes + '|' + ren.det; terminos[k] = terminos[k] || { deb: 0, cred: 0 };
    if (t.imp > 0) terminos[k].deb += t.imp; else terminos[k].cred -= t.imp;
  }
  const yaCerrado = !!(c.control && c.control.modo === 'cerrado');
  const resumen = [];
  for (const [mes, rs] of Object.entries(c.copiar.resumen || {})) for (const x of rs) {
    const t = { ...(terminos[mes + '|' + x.det] || { deb: 0, cred: 0 }) };
    // si el renglón usa una sola columna (como se viene cargando), los dos lados se netean en esa columna
    if (t.deb && t.cred) {
      if (!x.fDeb && x.fCred) { t.cred = r2(t.cred - t.deb); t.deb = 0; if (t.cred < 0) { t.deb = -t.cred; t.cred = 0; } }
      else if (x.fDeb && !x.fCred) { t.deb = r2(t.deb - t.cred); t.cred = 0; if (t.deb < 0) { t.cred = -t.deb; t.deb = 0; } }
    }
    const sumar = (f, v) => { if (!v || yaCerrado) return f ? fmtFormula(f) : ''; const term = String(r2(v)).replace('.', ','); return f ? fmtFormula(f) + '+' + term : '=' + term; };
    resumen.push({ mes, det: x.det, deb: sumar(x.fDeb, t.deb), cred: sumar(x.fCred, t.cred), tDeb: yaCerrado ? 0 : r2(t.deb), tCred: yaCerrado ? 0 : r2(t.cred), cambia: !!(t.deb || t.cred) && !yaCerrado });
  }
  // los renglones del mes que todavía no existen en el archivo (mes nuevo) se arman con los del mes anterior
  for (const k of Object.keys(terminos)) {
    const [mes, det] = k.split('|');
    if (yaCerrado || resumen.some(r => r.mes === mes && r.det === det)) continue;
    const t = terminos[k]; if (!t.deb && !t.cred) continue;
    resumen.push({ mes, det, deb: t.deb ? '=' + String(r2(t.deb)).replace('.', ',') : '', cred: t.cred ? '=' + String(r2(t.cred)).replace('.', ',') : '', tDeb: r2(t.deb), tCred: r2(t.cred), cambia: true, mesNuevo: true });
  }
  return { filas, resumen, nuevos: aj.nuevos.length, cambios: aj.cambios.length, cerrado: yaCerrado };
}
function cambiosCierre() {
  const hasta = S.sem.semana.hasta, out = [], detalle = [];
  for (const c of CUENTAS) {
    const d = ctaDatos(c.id);
    if (!d || d.sinExtracto) continue;
    const dc = datosCopiar(c.id);
    if (!dc || dc.cerrado) { detalle.push({ id: c.id, yaEstaba: true }); continue; }
    const aj = ajustesCuenta(c.id);
    const hoja = c.hoja, x = { id: c.id, nuevos: 0, correcciones: 0, terminos: 0, cheques: null };
    for (const n of aj.nuevos) { out.push({ tipo: 'alta', hoja, f: n.f, tipoOp: n.tipo || '', det: n.det, imp: n.imp, nota: n.nota || '' }); x.nuevos++; }
    for (const dl of localesParaArchivo(c.id)) { out.push({ tipo: 'edicion', hoja, buscar: { f: dl.f, det: dl.det, imp: dl.imp }, det: detDep(dl) }); x.locales = (x.locales || 0) + 1; }
    for (const ch of aj.cambios) { out.push({ tipo: 'edicion', hoja, buscar: { f: ch.f, det: ch.det, imp: ch.antes }, imp: ch.ahora, nota: `Importe original ${m$(ch.antes).replace('−', '')}` }); x.correcciones++; }
    for (const r of dc.resumen) if (r.tDeb || r.tCred) { out.push({ tipo: 'resumen', hoja, mes: r.mes, det: r.det, deb: r.tDeb, cred: r.tCred }); x.terminos++; }
    out.push({ tipo: 'marcador', hoja, f: d.hasta || hasta });
    if (c.cheques) {
      for (const q of (G().chequesNuevos || [])) { out.push({ tipo: 'alta', hoja, f: q.f, tipoOp: String(q.nro), det: q.benef, imp: -q.imp, nota: '' }); x.chNuevos = (x.chNuevos || 0) + 1; }
      const lista = (d.chequesPend || []).map(q => ({ f: q.f, nro: q.nro, benef: q.benef, imp: q.imp, vencido: window.Motor.diasEntre(q.f, d.hasta || hasta) > 30 }));
      out.push({ tipo: 'cheques', hoja, saldoBanco: d.control && d.control.saldoFin, lista }); x.cheques = lista.length;
    }
    detalle.push(x);
  }
  return { cambios: out, detalle };
}

// ---- Movimientos: lo que se carga a mano (antes, directo en el Excel) ----
function formMov(x = null) {
  const d = x ? x.datos : {};
  const cta = x ? x.cuenta : (localStorage.getItem('conc_mov_cta') || 'galicia');
  const egreso = x ? d.imp < 0 : true;
  const imp = x ? (d.formula ? d.formula.replace(/\./g, ',') : nAr(Math.abs(d.imp))) : '';
  return `<div class="fila mov-form">
      <div class="campo"><label for="m-cta-t">Cuenta</label>${comboHtml('m-cta', cta, nombreCta(cta), 'Escribí o elegí')}</div>
      <div class="campo"><label for="m-f">Fecha</label><input type="date" id="m-f" required value="${esc(d.f || hoyISO())}"></div>
      <div class="campo"><label for="m-top-t">Tipo Op.</label>${comboHtml('m-top', d.tipoOp || '', d.tipoOp || '', 'R, OP o n.º de cheque', 20)}</div>
    </div>
    <div class="campo"><label for="m-det-t">Detalle</label>${comboHtml('m-det', d.det || '', d.det || '', 'Escribí o elegí una descripción de las que ya se usan')}</div>
    <div class="fila mov-form">
      <div class="campo"><label>Movimiento</label>${segBtns([['ing', 'Ingreso (débito)'], ['egr', 'Egreso (crédito)']], egreso ? 'egr' : 'ing', 'msent')}</div>
      <div class="campo"><label for="m-imp">Importe</label><input id="m-imp" inputmode="decimal" autocomplete="off" value="${esc(imp)}" placeholder="Ej. 1.234,56 o 29465,28*1630"><small class="muted" id="m-imp-v"></small></div>
      ${x ? '' : `<div class="campo"><label for="m-cuo">Cuotas mensuales</label><input id="m-cuo" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="1"><small class="muted" id="m-cuo-v"></small></div>`}
    </div>
    <div class="campo"><label for="m-nota">Nota</label><input id="m-nota" maxlength="200" value="${esc(d.nota || '')}" placeholder="Opcional"></div>`;
}
function leerFormMov(el) {
  const cuenta = $('#m-cta', el).value, f = $('#m-f', el).value, det = $('#m-det', el).value.trim(), tipoOp = $('#m-top', el).value.trim();
  const egreso = $('[data-msent].on', el).dataset.msent === 'egr';
  const imp = window.Libro.leerImporte($('#m-imp', el).value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return { error: 'Falta la fecha.' };
  if (!det) return { error: 'Falta el detalle.' };
  if (!imp || !imp.valor) return { error: 'El importe no se entiende. Escribilo como en el Excel: 1.234,56 o 29465,28*1630.' };
  return { cuenta, datos: { f, tipoOp, det, imp: egreso ? -Math.abs(imp.valor) : Math.abs(imp.valor), formula: imp.formula ? imp.formula.replace(/^-/, '') : null, nota: $('#m-nota', el).value.trim() } };
}
function conectarFormMov(el) {
  $$('[data-msent]', el).forEach(b => b.onclick = () => { $$('[data-msent]', el).forEach(z => z.classList.toggle('on', z === b)); });
  const vi = () => { const r = window.Libro.leerImporte($('#m-imp', el).value); $('#m-imp-v', el).textContent = r && r.formula ? '= ' + m$(r.valor) : ''; };
  $('#m-imp', el).oninput = vi; vi();
  conectarCombo(el, 'm-cta', () => CUENTAS.map(c => ({ v: c.id, t: c.nombre, s: c.moneda === 'USD' ? 'Dólares' : '' })), { alElegir: (o) => { try { localStorage.setItem('conc_mov_cta', o.v); } catch (er) { /* sin storage */ } vi(); } });
  conectarCombo(el, 'm-top', () => [{ v: 'R', t: 'R', s: 'Recibo' }, { v: 'OP', t: 'OP', s: 'Orden de pago' }, { v: '-', t: '-', s: 'Entre cuentas' }], { libre: true });
  conectarCombo(el, 'm-det', () => detallesDe($('#m-cta', el).value), { libre: true, alElegir: (o) => { const b = $(`[data-msent="${o.signo < 0 ? 'egr' : 'ing'}"]`, el); if (b) b.click(); } });
  if (!fotoGuardada()) fotoArchivo().catch(() => null);
  const cu = $('#m-cuo', el);
  if (cu) { const vc = () => { const n = Number(cu.value) || 1, f = $('#m-f', el).value; $('#m-cuo-v', el).textContent = n > 1 && f ? `Hasta el ${fF(sumarMeses(f, n - 1))}` : ''; }; cu.oninput = vc; $('#m-f', el).onchange = vc; }
}
// Mismo día de cada mes (si el mes no lo tiene, el último día)
function sumarMeses(f, n) { const [a, m, d] = f.split('-').map(Number); const t = new Date(Date.UTC(a, m - 1 + n, 1)); const ult = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, ult)); return t.toISOString().slice(0, 10); }
// Guarda movimientos: se ven al instante y se graban por detrás
async function agregarMovs(lista, el) {
  const base = Date.now();
  const tmps = lista.map((r, i) => ({ id: -(base + i), cuenta: r.cuenta, datos: r.datos, estado: 'pendiente', por: S.user.email, at: new Date().toISOString() }));
  LB.info.movimientos = [...(LB.info.movimientos || []), ...tmps];
  toast(lista.length > 1 ? `${ent(lista.length)} cuotas agregadas` : 'Movimiento agregado');
  vMovimientos(el).then(() => { const d = $('#m-det-t', el); if (d && lista.length === 1 && matchMedia('(hover: hover)').matches) { d.focus(); d.blur(); } });
  let mal = 0, error = '';
  for (const t of tmps) {
    try { const res = await api('/api/movimientos', { method: 'POST', body: { cuenta: t.cuenta, datos: t.datos } }); LB.info.movimientos = LB.info.movimientos.map(m => m.id === t.id ? res.movimiento : m); }
    catch (e) { mal++; error = e.message; LB.info.movimientos = LB.info.movimientos.filter(m => m.id !== t.id); }
  }
  if (mal) toast(lista.length > 1 ? `No se guardaron ${mal} de ${lista.length} cuotas: ${error}` : 'No se guardó: ' + error, true);
  rapidaGuardar(rapidaClave('/api/libro'), LB.info); pintarContadores();
  if (location.hash === '#/movimientos' && !ocupadoParaRedibujar()) vMovimientos(el);
}
// Cuotas: se revisan (fecha e importe de cada una) antes de guardarlas
function modalCuotas(r, n, el) {
  const base = r.datos.det.replace(/[\s-]*\bcuotas?\b\s*\d*\s*(\/\s*\d+)?\s*$/i, '').trim(), mon = monedaCta(r.cuenta), sg = r.datos.imp < 0 ? -1 : 1;
  const filas = Array.from({ length: n }, (_, i) => ({ f: sumarMeses(r.datos.f, i), det: `${base} cuota ${i + 1}/${n}` }));
  modal(`<h2 style="margin-bottom:6px">Revisar las cuotas</h2><p class="muted" style="margin:0 0 12px">${esc(base)} · ${esc(nombreCta(r.cuenta))}. Se puede cambiar la fecha y el importe de cada una; si después una cuota viene distinta, se corrige al conciliar.</p>
    <div class="tabla-wrap tabla-scroll" style="max-height:46vh"><table><thead><tr><th>Cuota</th><th>Fecha</th><th>Importe</th></tr></thead><tbody>${filas.map((q, i) => `<tr><td class="nw"><b>${i + 1}/${n}</b></td><td><input type="date" data-cf="${i}" required value="${q.f}"></td><td><input data-ci="${i}" inputmode="decimal" value="${esc(nf.format(Math.abs(r.datos.imp)))}"></td></tr>`).join('')}</tbody></table></div>
    <div class="acciones" style="justify-content:space-between;margin-top:14px"><span>Total: <b id="cuo-tot"></b></span><span class="acciones"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.check}Guardar ${ent(n)} cuotas</button></span></div>`, {
    ancho: true, foco: false,
    alMontar: (m, cerrar) => {
      const imps = () => filas.map((_, i) => window.Libro.leerImporte($(`[data-ci="${i}"]`, m).value));
      const tot = () => { $('#cuo-tot', m).textContent = m$(imps().reduce((a, v) => a + (v ? Math.abs(v.valor) : 0), 0), mon); };
      $$('[data-ci]', m).forEach(i => { i.oninput = tot; }); tot();
      $('[data-no]', m).onclick = cerrar;
      $('[data-si]', m).onclick = () => {
        const v = imps(), fs = filas.map((_, i) => $(`[data-cf="${i}"]`, m).value);
        const k = v.findIndex((z, i) => !z || !z.valor || !fs[i]);
        if (k >= 0) { toast(`Falta la fecha o el importe de la cuota ${k + 1}.`, true); return; }
        cerrar();
        agregarMovs(filas.map((q, i) => ({ cuenta: r.cuenta, datos: { ...r.datos, f: fs[i], det: q.det, imp: sg * Math.abs(v[i].valor), formula: v[i].formula ? v[i].formula.replace(/^-/, '') : null } })), el);
      };
    },
  });
}
async function vMovimientos(el) {
  const info = LB.info || await cargarLibro();
  const puede = puedeConciliar();
  const pend = movsPendientes().slice().sort((a, b) => a.datos.f.localeCompare(b.datos.f) || a.id - b.id);
  const hoy = hoyISO();
  if (!info.version) {
    el.innerHTML = `<div class="encabezado"><div><h1>Movimientos</h1><p>Lo que se hace en el banco se carga acá y pasa solo al archivo de tesorería.</p></div></div>
      <div class="panel"><div class="vacio"><span class="grande">Falta el archivo de tesorería</span>Primero hay que importar el archivo actual en “Archivo de tesorería”.${esAdmin() ? `<p><a class="btn btn-acento" href="#/archivo">${ICO.doc}Ir a Archivo de tesorería</a></p>` : ''}</div></div>`;
    return;
  }
  const fila = (x) => { const d = x.datos, fut = d.f > hoy, mon = monedaCta(x.cuenta);
    return `<tr><td class="mono fecha">${fF(d.f)}</td><td class="nw">${esc(nombreCta(x.cuenta))}</td><td class="mono">${esc(d.tipoOp || '')}</td><td>${celda(d.det)}</td>
      <td class="num">${d.imp > 0 ? m$(d.imp, mon) : ''}</td><td class="num">${d.imp < 0 ? m$(-d.imp, mon) : ''}</td>
      <td>${fut ? '<span class="badge b-acc">Compromiso</span>' : '<span class="badge b-ok">Para conciliar</span>'}</td><td class="nw small muted">${esc(persona(x.por))}</td>
      ${puede ? `<td class="num nw">${x.id > 0 ? `<button class="btn btn-ghost btn-chico" data-medit="${x.id}">${ICO.doc}Editar</button><button class="btn btn-ghost btn-chico" data-mborr="${x.id}">${ICO.trash}Borrar</button>` : '<span class="cargando"></span>'}</td>` : ''}</tr>`; };
  el.innerHTML = `<div class="encabezado"><div><h1>Movimientos</h1><p>Lo que se hace en el banco (transferencias, pagos, depósitos) y los compromisos futuros (cuotas, cheques a fecha, impuestos). Pasa solo al archivo de tesorería: no hace falta abrir el Excel.</p></div></div>
    ${puede ? `<div class="panel panel-pad" style="margin-bottom:16px" id="mov-nuevo"><h2 style="margin:0 0 12px">Cargar un movimiento</h2>${formMov()}
      <div class="acciones" style="justify-content:flex-end"><button class="btn btn-acento" id="b-mov">${ICO.plus}Agregar</button></div></div>` : ''}
    <div class="panel"><div class="panel-titulo"><h2>Cargados</h2><span class="ayuda">${pend.length ? `${ent(pend.length)} movimientos todavía no pasaron al archivo: pasan cuando se cierra la semana` : 'Todo lo cargado ya está en el archivo'}</span></div>
      ${pend.length ? `<div class="tabla-wrap"><table><thead><tr><th>Fecha</th><th>Cuenta</th><th>Tipo Op.</th><th>Detalle</th><th class="num">Ingreso</th><th class="num">Egreso</th><th>Estado</th><th>Cargó</th>${puede ? '<th></th>' : ''}</tr></thead><tbody>${pend.map(fila).join('')}</tbody></table></div>`
        : '<div class="vacio"><span class="grande">Sin movimientos pendientes</span>Lo que se cargue aparece acá hasta que se cierre la semana.</div>'}</div>`;
  if (!puede) return;
  const caja = $('#mov-nuevo', el);
  conectarFormMov(caja);
  $('#b-mov', caja).onclick = () => {
    const r = leerFormMov(caja); if (r.error) { toast(r.error, true); return; }
    const n = Number($('#m-cuo', caja).value || 1);
    if (!Number.isInteger(n) || n < 1 || n > 180) { toast('La cantidad de cuotas tiene que ser un número entre 1 y 180.', true); return; }
    if (n > 1) modalCuotas(r, n, el); else agregarMovs([r], el);
  };
  $$('[data-mborr]', el).forEach(b => b.onclick = async () => {
    const id = Number(b.dataset.mborr), x = LB.info.movimientos.find(m => m.id === id); if (!x) return;
    if (!(await confirmar(`Se borra “${x.datos.det}” del ${fF(x.datos.f)} (${m$(x.datos.imp, monedaCta(x.cuenta))}).`, { boton: 'Borrar', peligro: true }))) return;
    LB.info.movimientos = LB.info.movimientos.filter(m => m.id !== id); vMovimientos(el); toast('Movimiento borrado');
    try { await api('/api/movimientos/' + id, { method: 'DELETE' }); }
    catch (e) { LB.info.movimientos = [...LB.info.movimientos, x]; vMovimientos(el); toast('No se borró: ' + e.message, true); }
    rapidaGuardar(rapidaClave('/api/libro'), LB.info);
  });
  $$('[data-medit]', el).forEach(b => b.onclick = () => {
    const id = Number(b.dataset.medit), x = LB.info.movimientos.find(m => m.id === id); if (!x) return;
    modal(`<h2 style="margin-bottom:12px">Editar movimiento</h2>${formMov(x)}<div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.check}Guardar</button></div>`, {
      ancho: true,
      alMontar: (m, cerrar) => {
        conectarFormMov(m);
        $('[data-no]', m).onclick = cerrar;
        $('[data-si]', m).onclick = async () => {
          const r = leerFormMov(m); if (r.error) { toast(r.error, true); return; }
          const antes = { ...x };
          Object.assign(x, { cuenta: r.cuenta, datos: r.datos }); cerrar(); vMovimientos(el); toast('Movimiento guardado');
          try { await api('/api/movimientos/' + id, { method: 'PUT', body: { cuenta: r.cuenta, datos: r.datos } }); }
          catch (e) { Object.assign(x, antes); vMovimientos(el); toast('No se guardó: ' + e.message, true); }
          rapidaGuardar(rapidaClave('/api/libro'), LB.info);
        };
      },
    });
  });
}

// ---------------------------------------------------------------------------
//  Lista que se puede escribir (cuentas, tipo, detalles): se tipea para filtrar o se elige con el mouse
// ---------------------------------------------------------------------------
const comboHtml = (id, valor, texto, ph = '', max = 160) => `<div class="combo" data-combo="${id}"><input type="hidden" id="${id}" value="${esc(valor)}"><input id="${id}-t" class="combo-in" autocomplete="off" role="combobox" aria-expanded="false" maxlength="${max}" value="${esc(texto)}" placeholder="${esc(ph)}"><button type="button" class="combo-ch" tabindex="-1" aria-label="Ver la lista">${ICO.chev}</button><div class="combo-pan" role="listbox" hidden></div></div>`;
// opciones(): [{ v, t, s }] · libre: vale cualquier texto (si no, vuelve al último elegido)
function conectarCombo(root, id, opciones, { libre = false, alElegir } = {}) {
  const caja = $(`[data-combo="${id}"]`, root), val = $('#' + id, caja), inp = $('#' + id + '-t', caja), pan = $('.combo-pan', caja);
  let elegido = { v: val.value, t: inp.value }, act = -1, vis = [];
  const cerrar = () => { pan.hidden = true; inp.setAttribute('aria-expanded', 'false'); act = -1; };
  const marcar = () => { const bs = $$('button', pan); bs.forEach((b, i) => b.classList.toggle('act', i === act)); if (bs[act]) bs[act].scrollIntoView({ block: 'nearest' }); };
  const abrir = (todo) => {
    const q = todo ? [] : normal(inp.value).split(/\s+/).filter(Boolean);
    vis = opciones().filter(o => { const n = normal(o.t); return q.every(p => n.includes(p)); });
    if (q.length) { const ini = (o) => normal(o.t).split(/[^a-z0-9$]+/).some(w => w.startsWith(q[0])) ? 0 : 1; vis.sort((a, b) => ini(a) - ini(b)); }
    vis = vis.slice(0, 60);
    pan.innerHTML = vis.map((o, i) => `<button type="button" role="option" data-i="${i}" class="${o.v === val.value ? 'sel' : ''}"><span>${esc(o.t)}</span>${o.s ? `<small>${esc(o.s)}</small>` : ''}</button>`).join('') || `<p>${libre ? 'No está en la lista: se guarda como lo escribas.' : 'Sin resultados.'}</p>`;
    pan.hidden = false; inp.setAttribute('aria-expanded', 'true'); act = -1;
  };
  const elegir = (o) => { elegido = { v: o.v, t: o.t }; val.value = o.v; inp.value = o.t; cerrar(); if (alElegir) alElegir(o); };
  inp.onfocus = () => { inp.select(); abrir(true); };
  inp.onclick = () => { if (pan.hidden) abrir(true); };
  inp.oninput = () => { if (libre) val.value = inp.value; abrir(false); };
  inp.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (pan.hidden) abrir(true); act = Math.max(0, Math.min(vis.length - 1, act + (e.key === 'ArrowDown' ? 1 : -1))); marcar(); }
    else if (e.key === 'Enter' && !pan.hidden) { const o = vis[act] || (!libre && vis[0]); if (o) { e.preventDefault(); elegir(o); } else cerrar(); }
    else if (e.key === 'Escape' && !pan.hidden) { e.stopPropagation(); cerrar(); }
  };
  inp.onblur = () => { cerrar(); if (libre) val.value = inp.value.trim(); else inp.value = elegido.t; };
  $('.combo-ch', caja).onmousedown = (e) => { e.preventDefault(); if (pan.hidden) inp.focus(), abrir(true); else cerrar(); };
  pan.onmousedown = (e) => { e.preventDefault(); const b = e.target.closest('[data-i]'); if (b) elegir(vis[Number(b.dataset.i)]); };
}

// ---------------------------------------------------------------------------
//  Foto del archivo de tesorería: se lee una vez por versión, por detrás, y queda guardada en el equipo
// ---------------------------------------------------------------------------
const FT = { v: 0, ctas: null, enCurso: null };
function fotoGuardada() {
  const v = LB.info && LB.info.version ? LB.info.version.id : 0;
  if (!v) return null;
  if (FT.v === v) return FT.ctas;
  try { const c = JSON.parse(localStorage.getItem('conc_foto') || 'null'); if (c && c.v === v && c.uid === rapidaClave('foto')) { FT.v = v; FT.ctas = c.ctas; return FT.ctas; } } catch (e) { /* sin storage */ }
  return null;
}
async function fotoArchivo() {
  if (!LB.info) await cargarLibro();
  const ya = fotoGuardada(); if (ya) return ya;
  if (!LB.info || !LB.info.version) return null;
  const v = LB.info.version.id;
  if (FT.enCurso && FT.enCurso.v === v) return FT.enCurso.p;
  const p = (async () => {
    const bytes = await bytesVersion(v);
    const ctas = await new Promise((ok, mal) => {
      const w = new Worker('foto.js?v=1.6.1');
      w.onmessage = (e) => { w.terminate(); e.data.ok ? ok(e.data.ctas) : mal(new Error(e.data.error)); };
      w.onerror = () => { w.terminate(); mal(new Error('No se pudo leer el archivo de tesorería.')); };
      w.postMessage(bytes);
    });
    FT.v = v; FT.ctas = ctas;
    try { localStorage.setItem('conc_foto', JSON.stringify({ v, uid: rapidaClave('foto'), ctas })); } catch (e) { /* sin lugar: se vuelve a leer la próxima vez */ }
    return ctas;
  })().finally(() => { FT.enCurso = null; });
  FT.enCurso = { v, p };
  return p;
}
// Descripciones que ya se usan en la cuenta (de más a menos usada); primero las de la cuenta y después las demás
function detallesDe(cuenta) {
  const f = fotoGuardada() || {}, vistos = new Set(), out = [];
  const poner = (id, propia) => { for (const [det, n, s, tipo] of ((f[id] || {}).dets || [])) { const k = normal(det); if (vistos.has(k)) continue; vistos.add(k); out.push({ v: det, t: det, s: propia ? `${ent(n)} ${n === 1 ? 'vez' : 'veces'}` : nombreCta(id), signo: s, tipo }); } };
  poner(cuenta, true);
  CUENTAS.forEach(c => { if (c.id !== cuenta) poner(c.id, false); });
  for (const [det, , n] of (S.sem ? G().descripciones || [] : [])) { const k = normal(det); if (vistos.has(k)) continue; vistos.add(k); out.push({ v: det, t: det, s: `${ent(n)} ${n === 1 ? 'vez' : 'veces'}` }); }
  return out;
}

// ---------------------------------------------------------------------------
//  Proyección por cuenta: último saldo conciliado + lo que está en el archivo + lo cargado en la app
// ---------------------------------------------------------------------------
const DIA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const diaTxt = (f) => `${DIA[new Date(f + 'T12:00:00Z').getUTCDay()]} ${fC(f)}`;
function proyeccion(foto) {
  const hoy = hoyISO(), out = {};
  for (const c of CUENTAS) {
    const x = foto[c.id]; if (!x || x.saldo === null) continue;
    // si la última semana conciliada termina en la misma fecha, manda el saldo del extracto
    const k = S.sem && hastaCta(c.id) === x.marca ? controlSaldo(c.id) : null;
    const banco = k && k.banco !== undefined && k.banco !== null ? k.banco : x.saldo;
    const its = x.filas.map(([f, tipo, det, imp]) => ({ f, tipo, det, imp, cheque: !!c.cheques && /^\d{4,}$/.test(tipo) }));
    for (const m of movsPendientes()) if (m.cuenta === c.id) its.push({ f: m.datos.f, tipo: m.datos.tipoOp || '', det: m.datos.det, imp: m.datos.imp, nuevo: true, cheque: false });
    for (const [f, nro, benef, imp, venc] of x.cheques) if (!chequeVencido({ f, vencido: !!venc })) its.push({ f: hoy, fCheque: f, tipo: nro, det: benef, imp: -imp, cheque: true, atrasado: true });
    its.sort((a, b) => a.f.localeCompare(b.f) || (b.imp > 0) - (a.imp > 0));
    const previo = r2(its.filter(i => i.f < hoy).reduce((a, i) => a + i.imp, 0));
    out[c.id] = { c, marca: x.marca, banco, previo, saldoHoy: r2(banco + previo), antes: its.filter(i => i.f < hoy), its: its.filter(i => i.f >= hoy) };
  }
  return out;
}
const saldoAl = (p, f) => r2(p.saldoHoy + p.its.filter(i => i.f <= f).reduce((a, i) => a + i.imp, 0));
function minimo(p, desde, hasta) {
  let min = { f: desde, s: saldoAl(p, desde) };
  for (const f of new Set(p.its.map(i => i.f))) if (f > desde && f <= hasta) { const s = saldoAl(p, f); if (s < min.s) min = { f, s }; }
  return min;
}
async function vProximos(el) {
  const sumar = window.Motor.sumarDias, hoy = hoyISO();
  const cab = (acc = '') => `<div class="encabezado"><div><h1>Próximos días</h1><p>Qué entra y qué sale de cada cuenta, día por día, y con cuánto saldo queda. Parte del último saldo conciliado y suma los renglones del archivo de tesorería, los cheques emitidos y los movimientos cargados. No incluye acreditaciones de tarjetas ni ventas futuras.</p></div>${acc}</div>`;
  let foto = fotoGuardada();
  if (!foto) {
    el.innerHTML = cab() + '<div class="panel"><div class="vacio"><span class="cargando"></span> Leyendo el archivo de tesorería…</div></div>';
    try { foto = await fotoArchivo(); } catch (e) { el.innerHTML = cab() + `<div class="panel"><div class="vacio">${esc(e.message)}</div></div>`; return; }
    if (location.hash !== '#/proximos') return;
    if (!foto) { el.innerHTML = cab() + '<div class="panel"><div class="vacio"><span class="grande">Falta el archivo de tesorería</span>Primero hay que importarlo en “Archivo de tesorería”.</div></div>'; return; }
  }
  const P = proyeccion(foto), ids = CUENTAS.map(c => c.id).filter(id => P[id]);
  const corr = S.filtro.proxSem || 0, d0 = sumar(hoy, corr * 7), dias = Array.from({ length: 7 }, (_, i) => sumar(d0, i)), dF = dias[6];
  const faltan = ids.map(id => ({ id, m: minimo(P[id], d0, dF) })).filter(x => x.m.s < 0);
  if (!S.filtro.proxCta || !P[S.filtro.proxCta]) S.filtro.proxCta = (faltan[0] || {}).id || ids[0];
  const sel = S.filtro.proxCta, hor = Number(S.filtro.proxHor || 15);
  const num = (v, mon) => mon === 'USD' ? new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(v).replace('-', '−') : mM(v);
  const ars = ids.filter(id => P[id].c.moneda === 'ARS');
  const fila = (id) => { const p = P[id], mon = p.c.moneda, mn = minimo(p, d0, dF);
    return `<tr class="click ${id === sel ? 'fila-sel' : ''}" data-pcta="${id}" tabindex="0"><td class="nw"><b>${esc(p.c.nombre)}</b></td><td class="num">${num(p.saldoHoy, mon)}</td>
      ${dias.map(f => { const s = saldoAl(p, f), hay = p.its.some(i => i.f === f); return `<td class="num ${s < 0 ? 'txt-neg' : hay ? '' : 'muted'}">${hay ? '<b>' : ''}${num(s, mon)}${hay ? '</b>' : ''}</td>`; }).join('')}
      <td class="nw">${mn.s < 0 ? `<span class="badge b-warn">Faltan ${num(-mn.s, mon)} el ${fC(mn.f)}</span>` : '<span class="badge b-ok">Alcanza</span>'}</td></tr>`; };
  const tot = (f) => ars.reduce((a, id) => a + (f ? saldoAl(P[id], f) : P[id].saldoHoy), 0);
  const p = P[sel], mon = p.c.moneda, lim = sumar(hoy, hor);
  // detalle de la cuenta: los cheques del día van juntos (se abren con un clic)
  const filasDet = []; let acc = p.saldoHoy;
  if (p.antes.length) filasDet.push({ f: null, det: `Ya cargado desde el ${fC(sumar(p.marca, 1))}, sin conciliar (${ent(p.antes.length)})`, imp: p.previo, s: acc, ver: 'antes' });
  for (const f of [...new Set(p.its.filter(i => i.f <= lim).map(i => i.f))]) {
    const g = p.its.filter(i => i.f === f), ch = g.filter(i => i.cheque);
    for (const i of g.filter(z => !z.cheque)) { acc = r2(acc + i.imp); filasDet.push({ f, det: i.det, tipo: i.tipo, imp: i.imp, s: acc, nuevo: i.nuevo }); }
    if (ch.length) { const t = r2(ch.reduce((a, i) => a + i.imp, 0)); acc = r2(acc + t); filasDet.push({ f, det: `${ent(ch.length)} ${ch.length === 1 ? 'cheque' : 'cheques'}${ch.some(i => i.atrasado) ? ' (incluye los que ya se podían cobrar)' : ''}`, imp: t, s: acc, ver: f }); }
  }
  const ent30 = p.its.filter(i => i.f <= lim && i.imp > 0).reduce((a, i) => a + i.imp, 0), sal30 = p.its.filter(i => i.f <= lim && i.imp < 0).reduce((a, i) => a + i.imp, 0), mn = minimo(p, hoy, lim);
  el.innerHTML = cab(puedeConciliar() ? `<div class="acciones"><a class="btn btn-acento" href="#/movimientos">${ICO.plus}Cargar movimiento</a></div>` : '') + `
    <div class="panel" style="margin-bottom:16px"><div class="panel-titulo"><h2>Saldo de cada cuenta al final del día</h2><div class="acciones prox-nav"><span class="ayuda">Pesos en millones · dólares completos</span>
        <button class="btn btn-chico" id="px-ant" ${corr ? '' : 'disabled'}>Anteriores</button><button class="btn btn-chico" id="px-sig">Siguientes</button></div></div>
      <div class="tabla-wrap"><table class="tabla-prox"><thead><tr><th>Cuenta</th><th class="num">Hoy al abrir</th>${dias.map(f => `<th class="num">${diaTxt(f)}</th>`).join('')}<th>Fondos</th></tr></thead><tbody>
      ${ids.map(fila).join('')}
      <tr class="fila-total"><td class="nw"><b>Total en pesos</b></td><td class="num"><b>${mM(tot())}</b></td>${dias.map(f => `<td class="num ${tot(f) < 0 ? 'txt-neg' : ''}"><b>${mM(tot(f))}</b></td>`).join('')}<td></td></tr></tbody></table></div></div>
    <div class="panel"><div class="panel-titulo"><h2>${esc(p.c.nombre)}: movimientos que vienen</h2>${segBtns([['7', '7 días'], ['15', '15 días'], ['30', '30 días']], String(hor), 'phor')}</div>
      <div class="panel-pad prox-res"><span>Último saldo conciliado al ${fF(p.marca)}: <b>${m$(p.banco, mon)}</b></span><span>Entra: <b class="txt-ok">${m0(ent30, mon)}</b></span><span>Sale: <b class="txt-neg">${m0(sal30, mon)}</b></span><span>Punto más bajo: <b class="${mn.s < 0 ? 'txt-neg' : ''}">${m0(mn.s, mon)}</b> el ${fC(mn.f)}</span></div>
      ${filasDet.length ? `<div class="tabla-wrap"><table class="tabla-parejas"><thead><tr><th>Fecha</th><th>Tipo Op.</th><th>Detalle</th><th class="num">Ingreso</th><th class="num">Egreso</th><th class="num">Saldo</th><th></th></tr></thead><tbody>
      ${filasDet.map(x => `<tr class="${x.ver ? 'click' : ''}" ${x.ver ? `data-pver="${x.ver}"` : ''}><td class="mono fecha">${x.f ? diaTxt(x.f) : 'Hasta hoy'}</td><td class="mono">${esc(x.tipo || '')}</td><td>${celda(x.det)}</td><td class="num">${x.imp > 0 ? m$(x.imp, mon) : ''}</td><td class="num">${x.imp < 0 ? m$(-x.imp, mon) : ''}</td><td class="num ${x.s < 0 ? 'txt-neg' : ''}"><b>${m$(x.s, mon)}</b></td>
        <td class="nw">${x.ver ? `<span class="tag">Ver detalle</span>` : x.nuevo ? '<span class="badge b-acc">En la app</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="vacio">No hay movimientos previstos en ${hor} días.</div>`}</div>`;
  const re = () => vProximos(el);
  $('#px-ant').onclick = () => { S.filtro.proxSem = Math.max(0, corr - 1); re(); };
  $('#px-sig').onclick = () => { S.filtro.proxSem = corr + 1; re(); };
  $$('[data-pcta]', el).forEach(t => { t.onclick = () => { S.filtro.proxCta = t.dataset.pcta; re(); }; t.onkeydown = (e) => { if (e.key === 'Enter') t.onclick(); }; });
  $$('[data-phor]', el).forEach(b => b.onclick = () => { S.filtro.proxHor = b.dataset.phor; re(); });
  $$('[data-pver]', el).forEach(t => t.onclick = () => {
    const v = t.dataset.pver, l = v === 'antes' ? p.antes : p.its.filter(i => i.f === v && i.cheque);
    modal(`<h2 style="margin-bottom:12px">${esc(p.c.nombre)}: ${v === 'antes' ? 'cargado sin conciliar' : 'cheques del ' + diaTxt(v)}</h2><div class="tabla-wrap tabla-scroll" style="max-height:60vh"><table><thead><tr><th>Fecha</th><th>${v === 'antes' ? 'Tipo Op.' : 'N.º'}</th><th>Detalle</th><th class="num">Importe</th></tr></thead><tbody>${l.map(i => `<tr><td class="mono fecha">${fF(i.fCheque || i.f)}</td><td class="mono">${esc(i.tipo)}</td><td>${celda(i.det)}</td><td class="num">${m$(i.imp, mon)}</td></tr>`).join('')}</tbody></table></div>`, { ancho: true, foco: false });
  });
}

// ---------------------------------------------------------------------------
//  Resumen para el mail: una imagen con lo que se elija mostrar, para pegar o adjuntar
// ---------------------------------------------------------------------------
const RES_OPC = [['saldos', 'Saldos por cuenta'], ['fondos', 'Vencimientos de los próximos 7 días'], ['cheques', 'Cheques emitidos y en cartera'], ['dolares', 'Cuentas en dólares']];
async function vResumen(el) {
  const cab = `<div class="encabezado"><div><h1>Resumen para el mail</h1><p>Se elige qué mostrar y se descarga o se copia como imagen, para pegarla en el mail de los viernes y sumarle los comentarios.</p></div></div>`;
  if (!S.sem) { el.innerHTML = cab + '<div class="panel"><div class="vacio"><span class="grande">Todavía no hay una semana conciliada</span>El resumen toma los saldos de la semana elegida.</div></div>'; return; }
  if (!S.filtro.res) { try { S.filtro.res = JSON.parse(localStorage.getItem('conc_resumen') || 'null'); } catch (e) { /* sin storage */ } if (!S.filtro.res) S.filtro.res = { saldos: true, fondos: true, cheques: true, dolares: true }; }
  let foto = fotoGuardada();
  if (!foto) { fotoArchivo().then(f => { if (f && location.hash === '#/resumen') vResumen(el); }).catch(() => null); }
  const o = S.filtro.res;
  el.innerHTML = cab + `<div class="panel panel-pad" style="margin-bottom:16px"><div class="res-opc">${RES_OPC.map(([k, t]) => `<label><input type="checkbox" data-res="${k}" ${o[k] ? 'checked' : ''}> ${t}</label>`).join('')}
      <span class="acciones"><button class="btn" id="res-cop">${ICO.copy}Copiar imagen</button><button class="btn btn-acento" id="res-baj">${ICO.doc}Descargar imagen</button></span></div></div>
    <div class="panel panel-pad res-vista"><canvas id="res-cv" aria-label="Resumen semanal de bancos"></canvas></div>`;
  const cv = $('#res-cv');
  try { await document.fonts.ready; } catch (e) { /* sin fuentes */ }
  await dibujarResumen(cv, o, foto);
  $$('[data-res]', el).forEach(i => i.onchange = () => { o[i.dataset.res] = i.checked; try { localStorage.setItem('conc_resumen', JSON.stringify(o)); } catch (e) { /* sin storage */ } dibujarResumen(cv, o, foto); });
  const blob = () => new Promise(r => cv.toBlob(r, 'image/png'));
  $('#res-baj').onclick = async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await blob()); a.download = `Bancos al ${S.sem.semana.hasta.split('-').reverse().join('-')}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Imagen descargada'); };
  $('#res-cop').onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob() })]); toast('Imagen copiada: se pega en el mail con Ctrl + V'); } catch (e) { toast('Este navegador no permite copiar imágenes. Usá “Descargar imagen”.', true); } };
}
let logoRes = null;
async function dibujarResumen(cv, o, foto) {
  if (!logoRes) logoRes = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = 'logo-negro.png'; });
  const sem = S.sem.semana, g = G() || {}, W = 900, M = 36, ESC = 2;
  const bloques = [];
  const saldo = (c) => { const k = controlSaldo(c.id); if (k && k.banco !== undefined && k.banco !== null) return k.banco; const x = foto && foto[c.id]; return x && x.saldo !== null ? x.saldo : null; };
  const cuentas = (mon) => CUENTAS.filter(c => c.moneda === mon).map(c => [c.nombre, saldo(c)]).filter(x => x[1] !== null);
  if (o.saldos) { const l = cuentas('ARS'); bloques.push({ t: 'Saldos en pesos', cols: ['Cuenta', 'Saldo'], filas: l.map(([n, s]) => [n, m$(s), s < 0]), total: ['Total', m$(l.reduce((a, x) => a + x[1], 0))] }); }
  if (o.dolares) { const l = cuentas('USD'); if (l.length) bloques.push({ t: 'Saldos en dólares', cols: ['Cuenta', 'Saldo'], filas: l.map(([n, s]) => [n, m$(s, 'USD'), s < 0]), total: ['Total', m$(l.reduce((a, x) => a + x[1], 0), 'USD')] }); }
  if (o.fondos && foto) {
    const P = proyeccion(foto), hoy = hoyISO(), lim = window.Motor.sumarDias(hoy, 7), l = [];
    for (const p of Object.values(P)) { if (p.c.moneda !== 'ARS') continue; const s = p.its.filter(i => i.f <= lim && i.imp < 0 && !i.cheque && !/franchris/i.test(i.det)); for (const i of s) l.push([i.f, p.c.nombre, i.det, i.imp]); }
    l.sort((a, b) => a[3] - b[3]); const top = l.slice(0, 8).sort((a, b) => a[0].localeCompare(b[0])), resto = l.slice(8);
    if (l.length) bloques.push({ t: `Vencimientos del ${fC(hoy)} al ${fC(lim)}`, cols: ['Detalle', 'Importe'], filas: [...top.map(x => [`${fC(x[0])}  ${x[1]} · ${x[2]}`, m$(-x[3])]), ...(resto.length ? [[`Otros ${resto.length}`, m$(-resto.reduce((a, x) => a + x[3], 0))]] : [])], total: ['Total', m$(-l.reduce((a, x) => a + x[3], 0))] });
  }
  if (o.cheques) {
    const pend = (g.cheques?.pendientes || []).filter(c => !chequeVencido(c)), fut = g.cheques?.futuros || [], car = g.cartera || [], sum = (a, k = 'imp') => a.reduce((t, x) => t + x[k], 0);
    bloques.push({ t: 'Cheques', cols: ['', 'Importe'], filas: [[`Emitidos que ya se pueden cobrar (${pend.length})`, m$(sum(pend))], [`Emitidos a vencer (${fut.length})`, m$(sum(fut))], [`En cartera (${car.length})`, m$(sum(car))]] });
  }
  const ALT = 30, alto = bloques.reduce((a, b) => a + 52 + (b.filas.length + (b.total ? 1 : 0)) * ALT, 0) + 124;
  cv.width = W * ESC; cv.height = alto * ESC; cv.style.aspectRatio = `${W} / ${alto}`;
  const x = cv.getContext('2d'); x.scale(ESC, ESC);
  const F = (p, s) => `${p} ${s}px "Instrument Sans", "Helvetica Neue", Arial, sans-serif`;
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, alto);
  if (logoRes) { const h = 38, w = logoRes.width * h / logoRes.height; x.drawImage(logoRes, M, 28, w, h); }
  x.textAlign = 'right'; x.fillStyle = '#15140f'; x.font = F(700, 20); x.fillText('Resumen de bancos', W - M, 44);
  x.fillStyle = '#6c6a62'; x.font = F(500, 14); x.fillText(`Conciliado del ${fF(sem.desde)} al ${fF(sem.hasta)}`, W - M, 66);
  x.fillStyle = '#4f7a28'; x.fillRect(M, 86, W - 2 * M, 3);
  let y = 112;
  const corta = (t, max) => { if (x.measureText(t).width <= max) return t; while (t.length && x.measureText(t + '…').width > max) t = t.slice(0, -1); return t + '…'; };
  for (const b of bloques) {
    x.textAlign = 'left'; x.fillStyle = '#15140f'; x.font = F(700, 16); x.fillText(b.t, M, y + 16);
    y += 28;
    b.filas.forEach((f, i) => {
      if (i % 2 === 0) { x.fillStyle = '#f6f5f2'; x.fillRect(M, y, W - 2 * M, ALT); }
      x.textAlign = 'left'; x.fillStyle = '#1c1b16'; x.font = F(500, 14.5); x.fillText(corta(f[0], W - 2 * M - 230), M + 12, y + 20);
      x.textAlign = 'right'; x.fillStyle = f[2] ? '#b3261e' : '#1c1b16'; x.font = F(600, 14.5); x.fillText(f[1], W - M - 12, y + 20);
      y += ALT;
    });
    if (b.total) { x.fillStyle = '#ebf2e1'; x.fillRect(M, y, W - 2 * M, ALT); x.fillStyle = '#456b22'; x.font = F(700, 14.5); x.textAlign = 'left'; x.fillText(b.total[0], M + 12, y + 20); x.textAlign = 'right'; x.fillText(b.total[1], W - M - 12, y + 20); y += ALT; }
    y += 24;
  }
}

// ---- Archivo de tesorería: descargar, cerrar la semana, importar, versiones ----
async function vArchivo(el) {
  const info = LB.info || await cargarLibro();
  const v = info.version, pend = movsPendientes();
  const sem = S.sem && S.sem.semana && S.sem.semana.id > 0 ? S.sem.semana : null;
  const libSem = G() && G().libro;
  const puedeCerrar = puedeConciliar() && v && sem && sem.estado !== 'cerrada' && libSem;
  const origenTxt = (x) => x.origen === 'importado' ? 'Importado' : (() => { const s = (S.tablero?.semanas || []).find(z => z.id === x.semana_id); return s ? `Semana del ${fC(s.desde)} al ${fC(s.hasta)}` : 'Semana cerrada'; })();
  el.innerHTML = `<div class="encabezado"><div><h1>Archivo de tesorería</h1><p>El archivo de siempre, guardado en la app. Se arma con los movimientos cargados y con cada semana cerrada, y se descarga con el mismo formato: hojas por banco, renglones del mes, “Saldo ok” y cheques pendientes.</p></div></div>
    ${!v ? `<div class="panel"><div class="vacio"><span class="grande">Todavía no se importó el archivo</span>Se importa una sola vez: el último archivo de tesorería cargado a mano pasa a ser el punto de partida.${esAdmin() ? `<p><button class="btn btn-acento" id="b-imp">${ICO.upload}Importar archivo</button></p>` : ''}</div></div>` : `
    <div class="kpis">
      ${kpi('Versión actual', fF(v.creado_at), `${v.origen === 'importado' ? 'Importada' : 'Semana cerrada'} · ${esc(persona(v.creado_por))}`)}
      ${kpi('Movimientos cargados', ent(pend.length), pend.length ? 'Pasan al cerrar la semana' : 'Todo está en el archivo', { href: '#/movimientos' })}
      ${kpi('Semana', sem ? `${fC(sem.desde)} al ${fC(sem.hasta)}` : '—', sem ? (sem.estado === 'cerrada' ? 'Cerrada' : libSem ? 'Conciliada, falta cerrarla' : 'Conciliada sin el archivo de la app') : 'Sin semana')}
    </div>
    <div class="panel panel-pad" style="margin-bottom:16px"><div class="acciones archivo-acc">
      <button class="btn btn-acento" id="b-bajar">${ICO.doc}Descargar Excel</button>
      ${puedeCerrar ? `<button class="btn" id="b-cerrar">${ICO.lock}Cerrar la semana</button>` : ''}
      ${esAdmin() ? `<button class="btn btn-ghost" id="b-imp">${ICO.upload}Importar archivo</button>` : ''}
    </div><p class="small muted" style="margin:10px 0 0">Descargar arma el archivo con todo lo cargado hasta ahora. ${puedeCerrar ? 'Cerrar la semana escribe lo conciliado: renglones nuevos, importes de los renglones del mes, el “Saldo ok” y los cheques pendientes del Galicia.' : sem && sem.estado === 'cerrada' ? 'La semana elegida ya está cerrada.' : sem && !libSem ? 'Para cerrar la semana, volvé a conciliarla: así se usa el archivo de la app.' : ''}</p></div>
    <div class="panel"><div class="panel-titulo"><h2>Versiones</h2><span class="ayuda">Se guardan completas las últimas 15</span></div>
      <div class="tabla-wrap"><table><thead><tr><th>Fecha</th><th>Origen</th><th>Por</th><th class="num">Tamaño</th><th></th></tr></thead><tbody>
      ${(info.versiones || []).map(x => `<tr><td class="nw">${fFH(x.creado_at)}</td><td>${celda(origenTxt(x))}</td><td class="nw">${esc(persona(x.creado_por))}</td><td class="num">${ent(Math.round((x.tam || 0) / 1024))} KB</td>
        <td class="num"><button class="btn btn-ghost btn-chico" data-vbajar="${x.id}">${ICO.doc}Descargar</button></td></tr>`).join('')}
      </tbody></table></div></div>`}
    <input type="file" id="f-imp" accept=".xlsx" hidden>`;
  const bi = $('#b-imp'); if (bi) bi.onclick = () => $('#f-imp').click();
  $('#f-imp').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importarLibro(f, el); };
  const bb = $('#b-bajar');
  if (bb) bb.onclick = async () => {
    bb.disabled = true; bb.innerHTML = '<span class="cargando"></span>Armando el archivo…';
    try { const r = await armarLibro({ todas: true }); descargar(r.buf, nombreArchivo()); const t = corregidasTxt(r.informe); toast(t ? 'Archivo descargado. ' + t : 'Archivo descargado'); if (r.informe.avisos.length) toast(r.informe.avisos.join(' '), true); }
    catch (e) { toast(e.message, true); }
    finally { bb.disabled = false; bb.innerHTML = `${ICO.doc}Descargar Excel`; }
  };
  $$('[data-vbajar]', el).forEach(b => b.onclick = async () => {
    const x = info.versiones.find(z => z.id === Number(b.dataset.vbajar));
    try { descargar(await bytesVersion(x.id), x.origen === 'importado' ? (x.nombre || 'Archivo de tesorería.xlsx') : nombreArchivo(String(x.creado_at).slice(0, 10))); }
    catch (e) { toast(e.message, true); }
  });
  const bc = $('#b-cerrar'); if (bc) bc.onclick = () => cerrarSemana(el);
}
async function importarLibro(file, el) {
  let res, buf;
  try {
    buf = new Uint8Array(await file.arrayBuffer());
    await exceljsListo();
    const wb = await window.Libro.abrir(buf);
    res = window.Libro.resumenHojas(wb);
  } catch (e) { toast('No se pudo leer el archivo: ' + e.message, true); return; }
  const faltan = CUENTAS.filter(c => !res[c.hoja]).map(c => c.hoja);
  if (CUENTAS.length - faltan.length < 3) { toast('Ese archivo no parece el de tesorería: no tiene las hojas de los bancos.', true); return; }
  const pend = movsPendientes().length;
  const filas = CUENTAS.filter(c => res[c.hoja]).map(c => { const x = res[c.hoja]; return `<tr><td class="nw"><b>${esc(c.nombre)}</b></td><td class="num">${ent(x.renglones)}</td><td class="nw">${x.ultimo ? fF(x.ultimo.fecha) : '—'}</td><td class="num">${x.ultimo ? m$(x.ultimo.saldo, c.moneda) : '—'}</td></tr>`; }).join('');
  modal(`<h2 style="margin-bottom:6px">Importar archivo de tesorería</h2><p class="muted" style="margin:0 0 12px">${esc(file.name)}. Revisá que el último “Saldo ok” de cada cuenta sea el que esperás: desde acá la app sigue sola.</p>
    <div class="tabla-wrap tabla-scroll" style="max-height:46vh"><table><thead><tr><th>Cuenta</th><th class="num">Renglones</th><th>Último “Saldo ok”</th><th class="num">Saldo</th></tr></thead><tbody>${filas}</tbody></table></div>
    ${faltan.length ? `<p class="small txt-neg">No están las hojas: ${esc(faltan.join(', '))}.</p>` : ''}
    ${pend ? `<p class="small txt-neg">Hay ${ent(pend)} movimientos cargados que no pasaron al archivo: al importar se descartan (el archivo nuevo ya tendría que tenerlos).</p>` : ''}
    <div class="acciones" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.upload}Importar</button></div>`, {
    ancho: true, foco: false,
    alMontar: (m, cerrar) => {
      $('[data-no]', m).onclick = cerrar;
      $('[data-si]', m).onclick = async (e) => {
        const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="cargando"></span>Importando…';
        try {
          const r = await subirLibro(buf, { origen: 'importado', nombre: file.name, resumen: res });
          LB.bytes.clear(); LB.bytes.set(r.id, buf);
          await refrescarLibro();
          cerrar(); toast('Archivo importado: desde ahora la app arma el archivo de tesorería');
          vArchivo(el);
        } catch (er) { b.disabled = false; b.innerHTML = `${ICO.upload}Importar`; toast(er.message, true); }
      };
    },
  });
}
async function subirLibro(buf, { origen, nombre, resumen, base, hasta, semana }) {
  const q = new URLSearchParams({ origen, nombre: nombre || '' });
  if (base) q.set('base', base); if (hasta) q.set('hasta', hasta); if (semana) q.set('semana', semana);
  const res = await fetch(`${API}/api/libro?${q}`, { method: 'POST', headers: { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/octet-stream', 'X-Resumen': encodeURIComponent(JSON.stringify(resumen || {})).slice(0, 19000) }, body: buf });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'No se pudo guardar el archivo (HTTP ' + res.status + ').');
  return d;
}
async function refrescarLibro() { try { localStorage.removeItem(rapidaClave('/api/libro')); } catch (e) { /* sin storage */ } LB.info = await api('/api/libro', { red: true }); rapidaGuardar(rapidaClave('/api/libro'), LB.info); return LB.info; }
async function cerrarSemana(el) {
  const sem = S.sem.semana, lib = G().libro;
  const info = await refrescarLibro().catch(() => LB.info);
  if (!info.version || info.version.id !== lib.version) { toast('El archivo de tesorería cambió desde que se concilió esta semana. Volvé a conciliarla y cerrala de nuevo.', true); return; }
  await cargarCF().catch(() => null);
  const { cambios, detalle } = cambiosCierre();
  const nLoc = detalle.reduce((a, x) => a + (x.locales || 0), 0);
  const nCh = detalle.reduce((a, x) => a + (x.chNuevos || 0), 0);
  const nClas = sinClasificar();
  const pendRev = todosRevisar().filter(it => !resuelto(it)).length;
  const conDif = CUENTAS.filter(c => estadoCta(c.id) === 'dif').map(c => c.nombre);
  const sinExt = CUENTAS.filter(c => { const d = ctaDatos(c.id); return !d || d.sinExtracto; }).map(c => c.nombre);
  const nMov = movsPendientes().filter(x => x.id > 0 && x.id <= lib.hasta).length;
  const filas = detalle.map(x => `<tr><td class="nw"><b>${esc(nombreCta(x.id))}</b></td>${x.yaEstaba ? '<td colspan="4" class="muted">Ya tenía su “Saldo ok”: no se toca</td>' : `<td class="num">${x.nuevos || '—'}</td><td class="num">${x.terminos || '—'}</td><td class="num">${x.correcciones || '—'}</td><td class="num">${x.cheques === null ? '—' : ent(x.cheques)}</td>`}</tr>`).join('');
  const avisos = [
    nClas ? `Hay ${ent(nClas)} renglones para clasificar: pasan al archivo con el nombre que trae el banco.` : '',
    pendRev ? `Quedan ${ent(pendRev)} casos sin resolver en “Para revisar”: no pasan al archivo.` : '',
    conDif.length ? `Cuentas con diferencia de saldo: ${conDif.join(', ')}.` : '',
    sinExt.length ? `Sin extracto (no se marca el “Saldo ok”): ${sinExt.join(', ')}.` : '',
  ].filter(Boolean);
  modal(`<h2 style="margin-bottom:6px">Cerrar la semana del ${fC(sem.desde)} al ${fC(sem.hasta)}</h2>
    <p class="muted" style="margin:0 0 12px">Pasa al archivo de tesorería: ${nMov ? `${ent(nMov)} movimientos cargados, ` : ''}lo resuelto en la conciliación${nLoc ? `, el nombre del local en ${ent(nLoc)} depósitos que decían “Ver Local”` : ''}${nCh ? `, ${ent(nCh)} cheques emitidos que todavía no estaban` : ''} y el “Saldo ok al ${fF(sem.hasta)}” de cada cuenta.</p>
    <div class="tabla-wrap tabla-scroll" style="max-height:40vh"><table><thead><tr><th>Cuenta</th><th class="num">Renglones nuevos</th><th class="num">Renglones del mes</th><th class="num">Importes corregidos</th><th class="num">Cheques pendientes</th></tr></thead><tbody>${filas}</tbody></table></div>
    ${avisos.length ? `<div class="aviso-borrador panel-pad small" style="margin-top:12px">${ICO.alert}<span>${avisos.map(esc).join('<br>')}</span></div>` : ''}
    <div class="acciones" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-no>Cancelar</button><button class="btn btn-acento" data-si>${ICO.lock}Cerrar la semana</button></div>`, {
    ancho: true, foco: false,
    alMontar: (m, cerrar) => {
      $('[data-no]', m).onclick = cerrar;
      $('[data-si]', m).onclick = async (e) => {
        const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="cargando"></span>Armando el archivo…';
        try {
          const r = await armarLibro({ hasta: lib.hasta, extra: cambios, corte: sem.hasta, todas: true });
          b.innerHTML = '<span class="cargando"></span>Guardando…';
          const sub = await subirLibro(r.buf, { origen: 'cierre', nombre: nombreArchivo(sem.hasta), base: lib.version, hasta: lib.hasta, semana: sem.id, resumen: { semana: sem.id, hojas: r.informe.hojas, avisos: r.informe.avisos } });
          LB.bytes.clear(); LB.bytes.set(sub.id, r.buf);
          sem.estado = 'cerrada';
          await Promise.all([refrescarLibro(), cargarTablero().catch(() => null)]);
          S.marco = null; cerrar();
          const t = corregidasTxt(r.informe);
          toast('Semana cerrada: el archivo de tesorería quedó actualizado.' + (t ? ' ' + t : ''));
          if (r.informe.avisos.length) setTimeout(() => toast(r.informe.avisos.join(' '), true), 2500);
          router();
        } catch (er) { b.disabled = false; b.innerHTML = `${ICO.lock}Cerrar la semana`; toast(er.message, true); }
      };
    },
  });
}

// ---------------------------------------------------------------------------
//  Cashflow
// ---------------------------------------------------------------------------
function catComp(d) {
  const t = normal(d);
  if (/franchris/.test(t)) return null; // transferencias entre cuentas propias
  if (/prestamo|leasing|cuota/.test(t)) return 'prest';
  if (/sicore|sire|\biva\b|arciba|iibb|convenio|cargas sociales|tasa|ganancias|afip|arca|sellos|monotributo|vep/.test(t)) return 'imp';
  if (/sueldo|\bsac\b|haberes|aguinaldo|liq final/.test(t)) return 'sueldos';
  return 'otros';
}
function vCashflow(el) {
  if (!S.sem) return sinSemana(el);
  const g = G(), hoy = hoyISO();
  const saldoHoy = CUENTAS.filter(c => c.moneda === 'ARS').reduce((a, c) => { const k = controlSaldo(c.id); return a + (k && k.banco ? k.banco : 0); }, 0);
  const yaCruzado = g.libro ? g.libro.hasta || 0 : 0;
  const cargados = movsPendientes().filter(m => (m.id < 0 || m.id > yaCruzado) && m.datos.f > S.sem.semana.hasta).map(m => ({ f: m.datos.f, cuenta: m.cuenta, moneda: monedaCta(m.cuenta), det: m.datos.det, imp: m.datos.imp }));
  const comp = [...(g.compromisos || []), ...cargados].filter(x => x.moneda === 'ARS' && catComp(x.det));
  const pend = (g.cheques?.pendientes || []).filter(c => !chequeVencido(c)), fut = g.cheques?.futuros || [];
  const semanal = (S.filtro.hor || 'semanas') === 'semanas';
  const clave = (f) => {
    if (!semanal) return f.slice(0, 7);
    const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10);
  };
  const B = new Map();
  const add = (k, col, v) => { if (!B.has(k)) B.set(k, { prest: 0, imp: 0, sueldos: 0, otros: 0, chE: 0, chC: 0 }); B.get(k)[col] += v; };
  const k0 = clave(hoy);
  comp.forEach(x => add(clave(x.f < hoy ? hoy : x.f), catComp(x.det), x.imp));
  pend.forEach(c => add(k0, 'chE', -c.imp));
  fut.forEach(c => add(clave(c.f < hoy ? hoy : c.f), 'chE', -c.imp));
  (g.cartera || []).forEach(c => add(clave(c.venc < hoy ? hoy : c.venc), 'chC', c.imp));
  let keys = [...B.keys()].sort();
  keys = semanal ? keys.slice(0, 8) : keys.slice(0, 7);
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const etq = (k) => semanal ? `Semana del ${fC(k)}` : `${MES[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
  let acc = saldoHoy;
  const filas = keys.map(k => { const b = B.get(k); const neto = b.prest + b.imp + b.sueldos + b.otros + b.chE + b.chC; acc += neto; return { k, b, neto, acc }; });
  const lim = window.Motor.sumarDias(hoy, 30);
  const egr30 = comp.filter(x => x.f <= lim && x.imp < 0).reduce((a, x) => a + x.imp, 0) - pend.reduce((a, c) => a + c.imp, 0) - fut.filter(c => c.f <= lim).reduce((a, c) => a + c.imp, 0);
  const ing30 = (g.cartera || []).filter(c => c.venc <= lim).reduce((a, c) => a + c.imp, 0);
  const max = Math.max(...filas.map(f => Math.abs(f.neto)), 1);
  el.innerHTML = `<div class="encabezado"><div><h1>Cashflow</h1><p>Parte del saldo real de los bancos en pesos y suma lo comprometido: los renglones futuros del archivo de tesorería (préstamos, impuestos, sueldos), los cheques emitidos sin debitar y los cheques en cartera. No incluye ventas ni cobranzas nuevas, ni las transferencias entre cuentas propias.</p></div></div>
    <div class="kpis">
      ${kpi('Saldo en bancos', m0(saldoHoy), `Pesos · extractos al ${fC(S.sem.semana.hasta)}`, { clase: 'pista' })}
      ${kpi('Salidas a 30 días', m0(egr30), 'Compromisos y cheques emitidos')}
      ${kpi('Cheques a cobrar a 30 días', m0(ing30), 'Cheques en cartera')}
      ${kpi('Saldo después de compromisos', m0(saldoHoy + egr30 + ing30), 'A 30 días, sin ventas ni cobranzas', { clase: saldoHoy + egr30 + ing30 < 0 ? 'alerta' : '' })}
    </div>
    ${segBtns([['semanas', 'Próximas 8 semanas'], ['meses', 'Próximos meses']], semanal ? 'semanas' : 'meses', 'hor')}
    <div class="panel"><div class="panel-titulo"><h2>Compromisos por ${semanal ? 'semana' : 'mes'}</h2><span class="ayuda">En millones de pesos</span></div><div class="tabla-wrap"><table class="tabla-cf"><thead><tr><th>${semanal ? 'Semana' : 'Mes'}</th><th class="num">Préstamos</th><th class="num">Impuestos</th><th class="num">Sueldos</th><th class="num">Otros</th><th class="num">Ch. propios</th><th class="num">Ch. cartera</th><th class="num">Neto</th><th class="num">Acumulado</th></tr></thead><tbody>
      ${filas.map(f => `<tr><td class="nw"><b>${etq(f.k)}</b></td>${['prest', 'imp', 'sueldos', 'otros', 'chE', 'chC'].map(c => `<td class="num">${f.b[c] ? mM(f.b[c]) : '—'}</td>`).join('')}<td class="num"><b class="${f.neto < 0 ? 'txt-neg' : 'txt-ok'}">${mM(f.neto)}</b></td><td class="num"><b class="${f.acc < 0 ? 'txt-neg' : ''}">${mM(f.acc)}</b></td></tr>`).join('') || '<tr><td colspan="9" class="muted">Sin compromisos cargados.</td></tr>'}
    </tbody></table></div></div>
    ${filas.length ? `<div class="panel"><div class="panel-titulo"><h2>Neto por ${semanal ? 'semana' : 'mes'}</h2><span class="ayuda">Salidas en rojo, entradas en verde</span></div>
      <div class="panel-pad"><div class="barras-cf">${filas.map(f => `<div class="bcf"><div class="bcf-v"><i class="${f.neto < 0 ? 'neg' : 'pos'}" style="height:${Math.max(3, Math.abs(f.neto) / max * 100)}%"></i></div><small>${etq(f.k).replace('Semana del ', '')}</small></div>`).join('')}</div></div></div>` : ''}`;
  $$('[data-hor]', el).forEach(b => b.onclick = () => { S.filtro.hor = b.dataset.hor; vCashflow(el); });
}

// ---------------------------------------------------------------------------
//  Reglas por banco, búsqueda y Mi cuenta
// ---------------------------------------------------------------------------
function vReglas(el) {
  const R = [
    ['Todos', 'Payway · Pago PCT · American Express · Tarjeta Naranja · liquidaciones Visa y Mastercard · pagos con transferencia y DEBIN de clientes · Transferencia PEI · liquidaciones de Mercado Pago', 'ACREDITACIONES TARJETAS DE CRED.', 'Suma (las devoluciones van al crédito)'],
    ['Provincia', 'Cargo a comercios', 'CARGOS A COMERCIOS (COMISIONES)', 'Suma'],
    ['Todos', 'Impuesto Ley 25.413 (débitos y créditos) y sus reversiones · pago de impuesto de Mercado Pago', 'IMP DEB Y CRED', 'Suma'],
    ['Todos', 'SIRCREB · ingresos brutos sobre créditos', 'RETENCIONES IIBB', 'Suma'],
    ['Todos', 'Retención / percepción Tucumán', 'RETENCIONES IIBB TUCUMÁN', 'Suma'],
    ['Todos', 'IVA tasa general · IVA básico · I.V.A. base', 'IVA CRÉDITO FISCAL', 'Suma'],
    ['Todos', 'Percepción IVA RG 2408', 'PERCEPCIÓN IVA', 'Suma'],
    ['Todos', 'Comisiones y gastos de cuenta', 'GASTOS Y COMISIONES BANCARIAS', 'Suma'],
    ['BBVA', 'GP-COM.TRANS · GP-GASTOS · Comercio ext. gastos de originación', 'COMISIONES COMEX', 'Suma'],
    ['BBVA', 'GP-IVA TASA · Comercio ext. IVA', 'IVA COMEX', 'Suma'],
    ['BBVA', 'GP-PERCEP.IV · Comercio ext. IVA percep.', 'PERCEP IVA COMEX', 'Suma'],
    ['Galicia', 'Débitos automáticos de aseguradoras', 'SEGUROS', 'Suma'],
    ['Galicia', 'eCheq Galicia / eCheq 48 hs. con número', 'Cheque emitido', 'Por número e importe'],
    ['Mercado Pago', 'Pagos y transferencias con el 0,6 % incluido', 'Renglón del pago + IMP DEB Y CRED', 'Se separa'],
    ['Provincia · Macro · BBVA', 'Débito de operaciones diversas · DB.CEXT · transferencias al exterior', 'Pago al exterior', 'Se abre con la liquidación'],
    ['Todos', 'Cuota de préstamo con otro importe', 'Renglón de la cuota', 'Toma el importe del banco y anota el original'],
    ['Todos', 'Varios movimientos que suman un renglón (o al revés)', 'Renglón del archivo', 'Se propone para confirmar'],
    ['Todos', 'Rechazo y reingreso del mismo importe en el día', '—', 'Se anulan entre sí'],
  ];
  el.innerHTML = `<div class="encabezado"><div><h1>Reglas por banco</h1><p>Cómo se agrupan los movimientos chicos en los renglones del mes y cómo se cruzan los demás. Salen de la forma en que se viene conciliando: con la semana del 11/12 al 17/12/2026 dieron igual, al centavo, a lo que se había cargado a mano. Un concepto solo se agrupa si la hoja de la cuenta tiene ese renglón en el mes.</p></div></div>
    <div class="panel"><div class="tabla-wrap"><table><thead><tr><th>Banco</th><th>Concepto del extracto</th><th>Renglón del archivo</th><th>Cómo</th></tr></thead><tbody>
      ${R.map(r => `<tr><td class="nw"><b>${r[0]}</b></td><td>${celda(r[1])}</td><td>${celda(r[2])}</td><td>${celda(r[3])}</td></tr>`).join('')}</tbody></table></div></div>`;
}
function vBuscar(el) {
  if (!S.sem) return sinSemana(el);
  const q = normal(S.q), qn = String(S.q || '').replace(/[.\s$]/g, '').replace(',', '.');
  const res = [];
  if (q.length >= 2) for (const c of CUENTAS) {
    const d = ctaDatos(c.id); if (!d) continue;
    for (const p of d.pares || []) {
      const t = normal(`${p.c} ${p.det} ${p.tipo}`), imp = Math.abs(p.i).toFixed(2);
      if (t.includes(q) || (/^\d+(\.\d+)?$/.test(qn) && imp.startsWith(qn))) res.push({ c, f: p.f, txt: p.c, det: p.det, i: p.i });
    }
    for (const it of d.revisar || []) for (const x of [...it.banco, ...it.archivo]) {
      const t = normal(`${x.c || ''} ${x.det || ''}`), imp = Math.abs(x.i).toFixed(2);
      if (t.includes(q) || (/^\d+(\.\d+)?$/.test(qn) && imp.startsWith(qn))) res.push({ c, f: x.f, txt: x.c || x.det, det: it.titulo, i: x.i });
    }
  }
  el.innerHTML = `<div class="encabezado"><div><h1>Búsqueda</h1><p>${q ? `“${esc(S.q)}” en la semana del ${fF(S.sem.semana.desde)} al ${fF(S.sem.semana.hasta)}` : 'Escribí arriba un importe, un concepto, un número de cheque o un proveedor.'}</p></div></div>
    <div class="panel">${res.length ? `<div class="tabla-wrap tabla-scroll"><table><thead><tr><th>Cuenta</th><th>Fecha</th><th>Movimiento</th><th>Renglón</th><th class="num">Importe</th></tr></thead><tbody>
      ${res.slice(0, 300).map(r => `<tr class="click" data-ir="#/cuenta/${r.c.id}"><td class="nw">${esc(r.c.nombre)}</td><td class="mono fecha">${fF(r.f)}</td><td>${celda(r.txt, 'class="celda-txt mono"')}</td><td>${celda(r.det)}</td><td class="num">${m$(r.i, r.c.moneda)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="vacio">${q ? 'No se encontró nada.' : ''}</div>`}</div>`;
  conectarIr(el);
}
function vMiCuenta(el) {
  const u = S.user || {};
  el.innerHTML = `<div class="encabezado"><div><h1>Mi cuenta</h1><p>${u.nombre && !String(u.nombre).includes('@') ? esc(u.nombre) + ' · ' : ''}${esc(u.email || '')} · ${esc(nombreRol())}</p></div></div>
    <div class="grilla-tarjetas"><div class="panel panel-pad"><h2 style="margin-bottom:8px">Instalar en el celular</h2><div data-instalar></div></div>
    <div class="panel panel-pad"><h2 style="margin-bottom:12px">Usuario y contraseña</h2>
      <p class="muted">Usás el mismo usuario en todas las herramientas de Lucciano's. La contraseña y los permisos se manejan desde el portal.</p>
      <a class="btn btn-negro" href="${PORTAL}" style="text-decoration:none">Ir al portal</a></div>
    ${puedeConciliar() && S.sem && S.sem.semana.id > 0 ? `<div class="panel panel-pad"><h2 style="margin-bottom:8px">Semana del ${fF(S.sem.semana.desde)} al ${fF(S.sem.semana.hasta)}</h2>
      ${S.sem.semana.libro_version ? `<p class="muted">Está cerrada y ya pasó al archivo de tesorería. Para corregir algo, cargá el movimiento en “Movimientos”.</p>`
        : LB.info && LB.info.version && S.sem.semana.estado !== 'cerrada' ? `<p class="muted">Cuando esté todo revisado, cerrala desde “Archivo de tesorería”: así lo conciliado pasa al archivo.</p><div class="acciones"><a class="btn" href="#/archivo">${ICO.lock}Ir a cerrar la semana</a>${esAdmin() ? `<button class="btn btn-rojo" id="b-borrar">${ICO.trash}Borrar la semana</button>` : ''}</div>`
        : `<p class="muted">${S.sem.semana.estado === 'cerrada' ? 'Está cerrada: no se pueden hacer cambios.' : 'Cuando esté todo revisado, cerrala para que no se modifique.'}</p>
      <div class="acciones"><button class="btn" id="b-estado">${S.sem.semana.estado === 'cerrada' ? ICO.unlock + 'Reabrir la semana' : ICO.lock + 'Cerrar la semana'}</button>${esAdmin() ? `<button class="btn btn-rojo" id="b-borrar">${ICO.trash}Borrar la semana</button>` : ''}</div>`}</div>` : ''}</div>`;
  $$('[data-instalar]', el).forEach(x => pintarInstalar(x));
  const be = $('#b-estado'); if (be) be.onclick = async () => {
    const nuevo = S.sem.semana.estado === 'cerrada' ? 'abierta' : 'cerrada';
    S.sem.semana.estado = nuevo; guardarSemanaLocal(); vMiCuenta(el); toast(nuevo === 'cerrada' ? 'Semana cerrada' : 'Semana reabierta');
    try { await api(`/api/semana/${S.sem.semana.id}/estado`, { method: 'POST', body: { estado: nuevo } }); await cargarTablero(); S.marco = null; router(); }
    catch (e) { toast('No se guardó: ' + e.message, true); }
  };
  const bb = $('#b-borrar'); if (bb) bb.onclick = async () => {
    if (!await confirmar('Se borra la semana con todo lo revisado. Después se puede volver a subir.', { boton: 'Borrar', peligro: true })) return;
    try { await api(`/api/semana/${S.sem.semana.id}`, { method: 'DELETE' }); try { localStorage.removeItem(rapidaClave('/api/semana/' + S.sem.semana.id)); } catch (e) { /* sin storage */ } S.sem = null; S.semId = null; await cargarTablero(); S.marco = null; location.hash = '#/inicio'; toast('Semana borrada'); }
    catch (e) { toast(e.message, true); }
  };
}

// ===========================================================================
//  Marco común de Herramientas: botón "‹ Herramientas" y ruta arriba (igual en todas las apps)
// ===========================================================================
(function marcoHerramientas() {
  try { if (localStorage.getItem('herr_portal') === '0') return; } catch (e) { /* sin storage */ }
  document.head.insertAdjacentHTML('beforeend', `<style id="herr-marco">
    .herr-volver { display: flex !important; align-items: center; gap: 9px; margin: 0 0 14px; padding: 10px 12px !important; border-radius: 12px !important; background: #15140f !important; color: #fff !important; text-decoration: none !important; font: 600 14px/1.1 'Instrument Sans', system-ui, sans-serif !important; box-shadow: none !important; }
    .herr-volver:hover { background: #2c2a22 !important; }
    .herr-volver svg { width: 16px !important; height: 16px !important; flex: none; color: #fff !important; }
    .herr-volver b { flex: 1; font-weight: 600; }
    .herr-ruta { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; }
    .herr-ruta a { color: inherit; opacity: .6; text-decoration: none; }
    .herr-ruta a:hover { opacity: 1; text-decoration: underline; }
    .herr-ruta i { font-style: normal; opacity: .45; }
  </style>`);
  const FLECHA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
  const GRILLA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
  const poner = () => {
    document.querySelectorAll('aside.side').forEach(s => {
      if (s.querySelector('.herr-volver')) return;
      const br = s.querySelector(':scope > .brand, :scope > .v-brand');
      (br || s).insertAdjacentHTML(br ? 'afterend' : 'afterbegin', `<a class="herr-volver" href="https://herramientas.luccianos.com.ar" title="Volver a Herramientas">${FLECHA}<b>Herramientas</b>${GRILLA}</a>`);
    });
    document.querySelectorAll('header.top .crumbs').forEach(c => {
      if (!c.querySelector('.herr-ruta')) c.insertAdjacentHTML('afterbegin', `<span class="herr-ruta"><a href="https://herramientas.luccianos.com.ar">Herramientas</a><i>/</i><span>Conciliaciones</span><i>/</i></span> `);
    });
  };
  new MutationObserver(poner).observe(document.documentElement, { childList: true, subtree: true });
  poner();
})();

/* ---- Aviso de versión nueva (igual en todas las herramientas) ---- */
(function avisoVersionNueva() {
  const APP = 'Conciliaciones', MODO = 'v', BUILD = '';
  let mostrado = false, base = null;
  try { const u = new URL(location.href); if (u.searchParams.has('act')) { u.searchParams.delete('act'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } } catch (e) { /* nada */ }
  async function hayNueva() {
    if (MODO === 'v') {
      const s = document.querySelector('script[src*="app.js"]');
      const actual = s && (s.getAttribute('src').match(/[?&]v=([^&]+)/) || [])[1];
      if (!actual) return false;
      const html = await (await fetch('index.html?_v=' + Date.now(), { cache: 'no-store' })).text();
      const nueva = (html.match(/app\.js\?v=([^"'&]+)/) || [])[1];
      return !!nueva && nueva !== actual;
    }
    const html = await (await fetch(location.pathname + '?_v=' + Date.now(), { cache: 'no-store' })).text();
    if (base === null) { base = html; return false; }
    return html !== base;
  }
  async function actualizar(b) {
    b.disabled = true; b.textContent = 'Actualizando…';
    try {
      if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    } catch (e) { /* igual se recarga */ }
    try { const u = new URL(location.href); u.searchParams.set('act', Date.now()); location.replace(u.toString()); } catch (e) { location.reload(); }
  }
  function mostrar() {
    if (mostrado) return; mostrado = true;
    document.head.insertAdjacentHTML('beforeend', `<style id="herr-version">
      .herr-version { position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); z-index: 9999;
        display: flex; align-items: center; gap: 14px; padding: 10px 10px 10px 18px; border-radius: 999px; background: #15140f; color: #fff;
        font: 500 14px/1.2 'Instrument Sans', system-ui, sans-serif; box-shadow: 0 14px 34px rgba(21,20,15,.25); animation: herr-v-in .35s cubic-bezier(.16,1,.3,1); max-width: calc(100vw - 24px); }
      .herr-version b { font-weight: 600; }
      .herr-version button { border: 0; border-radius: 999px; padding: 9px 16px; background: #A8C686; color: #1d2f0d; font: 700 13.5px 'Instrument Sans', system-ui, sans-serif; cursor: pointer; white-space: nowrap; }
      .herr-version button:hover { background: #b9d59a; }
      @keyframes herr-v-in { from { opacity: 0; transform: translate(-50%, 12px); } }
      @media (max-width: 860px) { .herr-version { bottom: calc(86px + env(safe-area-inset-bottom, 0px)); } }
    </style>`);
    const d = document.createElement('div');
    d.className = 'herr-version'; d.setAttribute('role', 'status');
    d.innerHTML = `<span><b>Hay una versión nueva</b> de ${APP}</span><button type="button">Actualizar</button>`;
    d.querySelector('button').onclick = (e) => actualizar(e.currentTarget);
    document.body.appendChild(d);
  }
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('#b-actualizar, #v-refrescar');
    if (b) hayNueva().then(n => { if (n) actualizar(document.createElement('button')); }).catch(() => null);
  }, true);
  const revisar = () => { if (!mostrado && navigator.onLine !== false) hayNueva().then(n => { if (n) mostrar(); }).catch(() => null); };
  setTimeout(revisar, 4000);
  setInterval(revisar, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisar(); });
})();

/* ==== Celular (2026-12-09, igual en todas las apps): en el celu cada tabla pasa a tarjetas. Esto le pone a cada
   celda el nombre de su columna (data-l) para que se lea "Columna ... valor". En la compu no cambia nada. ==== */
(function () {
  const celu = window.matchMedia('(max-width: 700px)');
  function etiquetar() {
    if (!celu.matches) return;
    document.querySelectorAll('table:not(.no-tarjeta):not(.tcelu)').forEach(t => {
      if (t.closest('.no-tarjeta, svg')) return;
      if (!t.tBodies.length || !t.offsetWidth) return;
      const caja = t.parentElement;
      if (t.offsetWidth <= Math.min(caja ? caja.clientWidth : innerWidth, document.documentElement.clientWidth) + 2) return;
      t.classList.add('tcelu');
    });
    document.querySelectorAll('table.tcelu').forEach(t => {
      const cab = t.tHead && t.tHead.rows.length ? t.tHead.rows[t.tHead.rows.length - 1] : null;
      if (!cab) { t.querySelectorAll('td:not([data-l])').forEach(td => td.setAttribute('data-l', '')); return; }
      const nombres = [];
      for (const th of cab.cells) { const n = (th.textContent || '').replace(/[↑↓↕▲▼]/g, '').trim(); for (let i = 0; i < (th.colSpan || 1); i++) nombres.push(n); }
      for (const tb of [...t.tBodies, ...(t.tFoot ? [t.tFoot] : [])]) for (const tr of tb.rows) {
        let i = 0;
        for (const td of tr.cells) { if (!td.hasAttribute('data-l')) td.setAttribute('data-l', td.colSpan > 1 ? '' : (nombres[i] || '')); i += td.colSpan || 1; }
      }
    });
  }
  let pend = 0;
  const mo = new MutationObserver(() => { if (!pend) pend = requestAnimationFrame(() => { pend = 0; etiquetar(); }); });
  const arrancar = () => { etiquetar(); mo.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) arrancar(); else document.addEventListener('DOMContentLoaded', arrancar);
  celu.addEventListener?.('change', etiquetar);
})();
