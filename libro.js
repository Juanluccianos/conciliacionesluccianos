/* =============================================================================
 *  libro.js — El archivo de tesorería guardado en la app (Conciliaciones bancarias)
 *  Arma el Excel con el formato de siempre: parte del archivo base y le aplica los cambios
 *  (movimientos cargados, renglones del mes, "Saldo ok", cheques pendientes del Galicia).
 *  Usa ExcelJS para no perder colores ni formatos. Funciona en el navegador y en node (pruebas).
 * ============================================================================= */
(function (raiz) {
'use strict';
const EJ = () => raiz.ExcelJS || (typeof require === 'function' ? require('exceljs') : null);

const sinAc = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const RE_MES = /^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)-(\d{4})$/i;
const MES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MES_CAP = MES_LARGO.map(m => m[0].toUpperCase() + m.slice(1));
const RE_MARCA = /^Saldo ok al/i;

function letra(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
function numCol(l) { let n = 0; for (const ch of l) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
const fechaUTC = (iso) => new Date(iso + 'T00:00:00.000Z');
const fCorta = (iso) => iso.split('-').reverse().join('-');

// ---------------------------------------------------------------------------
//  Valores de celdas
// ---------------------------------------------------------------------------
function esFormula(v) { return v && typeof v === 'object' && !(v instanceof Date) && ('formula' in v || 'sharedFormula' in v); }
function crudo(c) {
  const v = c.value;
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (esFormula(v)) { const r = v.result; return r && typeof r === 'object' && r.error ? null : (r ?? null); }
    if (v.richText) return v.richText.map(t => t.text).join('');
    if ('text' in v) return v.text;
    if (v.error) return null;
    return null;
  }
  return v;
}
function celda(ws, r, c) { const row = ws.findRow(r); return row ? row.findCell(c) || null : null; }
function cr(ws, r, c) { const x = celda(ws, r, c); return x ? crudo(x) : null; }
function tx(ws, r, c) { const x = celda(ws, r, c); return x ? texto(x) : ''; }
function texto(c) { const v = crudo(c); return v == null ? '' : (v instanceof Date ? v.toISOString() : String(v)).trim(); }
function numDe(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const t = v.trim().replace(/\s/g, ''); if (!t) return 0; const n = /,\d{1,2}$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t); return isFinite(n) ? n : 0; }
  return 0;
}
function isoDe(v) {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 30000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  if (typeof v === 'string') { const m = v.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return null;
}
const mesDe = (iso) => iso.slice(0, 7);
const clonar = (o) => (o ? JSON.parse(JSON.stringify(o)) : {});

// Las fórmulas compartidas pasan a fórmulas comunes: así se pueden mover filas sin romperlas
function normalizar(wb) {
  wb.eachSheet(ws => {
    const pend = [];
    ws.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: false }, c => {
      const v = c.value;
      if (v && typeof v === 'object' && (v.sharedFormula || v.shareType)) pend.push([c, c.formula, v.result]);
    }));
    for (const [c, f, res] of pend) c.value = { formula: f, result: res };
  });
}

// ---------------------------------------------------------------------------
//  Fórmulas: mover referencias y calcular (sumas, restas, productos y SUM)
// ---------------------------------------------------------------------------
function moverRefs(f, mapa) {
  return String(f).split(/("[^"]*")/).map((parte, i) => i % 2 ? parte : parte.replace(/(?<![A-Za-z_!])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(A-Za-z_])/g, (m, d1, col, d2, fila) => d1 + col + d2 + mapa(Number(fila)))).join('');
}
function evaluar(f, valor) {
  // valor(ref) devuelve el número de una celda ("H12"); devuelve null si la fórmula no es aritmética simple
  const s = String(f).replace(/^=/, '').replace(/\$/g, '');
  let i = 0;
  const esp = () => { while (s[i] === ' ') i++; };
  function prim() {
    esp();
    if (s[i] === '(') { i++; const v = suma(); esp(); if (s[i] !== ')') throw 0; i++; return v; }
    if (s[i] === '+') { i++; return prim(); }
    if (s[i] === '-') { i++; return -prim(); }
    let m = s.slice(i).match(/^SUM\(([A-Z]{1,3})(\d+):([A-Z]{1,3})(\d+)\)/i);
    if (m) { i += m[0].length; let t = 0; for (let c = numCol(m[1].toUpperCase()); c <= numCol(m[3].toUpperCase()); c++) for (let r = Number(m[2]); r <= Number(m[4]); r++) t += valor(letra(c) + r); return t; }
    m = s.slice(i).match(/^([A-Z]{1,3})(\d+)(?![\d(])/);
    if (m) { i += m[0].length; return valor(m[1] + m[2]); }
    m = s.slice(i).match(/^\d+(\.\d+)?([eE][-+]?\d+)?/);
    if (m) { i += m[0].length; return Number(m[0]); }
    throw 0;
  }
  function prod() { let v = prim(); for (;;) { esp(); if (s[i] === '*') { i++; v *= prim(); } else if (s[i] === '/') { i++; const d = prim(); v = d ? v / d : 0; } else return v; } }
  function suma() { let v = prod(); for (;;) { esp(); if (s[i] === '+') { i++; v += prod(); } else if (s[i] === '-') { i++; v -= prod(); } else return v; } }
  try { const v = suma(); esp(); return i === s.length && isFinite(v) ? v : null; } catch (e) { return null; }
}
// Importe escrito como en el Excel: "1.234,56", "73049*1756" o "=29465,28*1630" → { valor, formula }
function leerImporte(txt) {
  let t = String(txt == null ? '' : txt).trim().replace(/^=/, '').replace(/\s/g, '').replace(/\$/g, '');
  if (!t) return null;
  const aNum = (p) => { if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(p) || /,\d+$/.test(p)) return p.replace(/\./g, '').replace(',', '.'); return p; };
  const f = t.replace(/[\d.,]+/g, (p) => aNum(p));
  if (!/^[-+*/()\d.]+$/.test(f)) return null;
  const v = evaluar(f, () => 0);
  if (v === null) return null;
  return { valor: r2(v), formula: /[*/+()]|.-/.test(f) ? f : null };
}

// ---------------------------------------------------------------------------
//  Lectura de una hoja: columnas, área de renglones, meses, renglones del mes, "Saldo ok", bloque de cheques
// ---------------------------------------------------------------------------
function escanear(ws) {
  const maxR = ws.rowCount, maxC = Math.max(ws.columnCount, 8);
  let hr = -1, cols = {};
  for (let r = 1; r <= Math.min(10, maxR); r++) {
    const fila = [];
    for (let c = 1; c <= maxC; c++) fila[c] = sinAc(tx(ws, r, c));
    if (fila.includes('FECHA') && fila.includes('DETALLE')) { hr = r; fila.forEach((x, i) => { if (x && !cols[x]) cols[x] = i; }); break; }
  }
  if (hr < 0) return null;
  const cF = cols['FECHA'], cD = cols['DETALLE'];
  const cT = cols['TIPO OP.'] || cols['TIPO OP'] || null;
  const cDeb = cols['DEBITO'] || cD + 1, cCred = cols['CREDITO'] || cD + 2, cS = cols['SALDO'] || cD + 3;
  const sc = { hr, cols: { cF, cT, cD, cDeb, cCred, cS, cM: cS + 1 }, maxC, fin: maxR, filas: [], porFila: new Map(), bloque: null, saldoBanco: null };
  for (let r = hr + 1; r <= maxR; r++) {
    let t = '';
    for (let c = 1; c <= Math.min(maxC, 12); c++) t += ' ' + tx(ws, r, c);
    if (/cheques pendientes de acreditaci/i.test(t)) { sc.bloque = { hdr: r }; if (sc.fin === maxR) sc.fin = r - 1; break; }
    if (/^SALDO BANCO/i.test(tx(ws, r, cD))) { sc.saldoBanco = r; if (sc.fin === maxR) sc.fin = r - 1; }
  }
  if (sc.saldoBanco) { while (sc.fin > hr && filaVacia(ws, sc, sc.fin) && !tx(ws, sc.fin, sc.cols.cM)) sc.fin--; }
  let mes = null, enRes = false, ultimoRes = false;
  for (let r = hr + 1; r <= sc.fin; r++) {
    let mesTxt = null, colMes = null;
    for (let c = 1; c <= Math.max(cF, 4); c++) { const v = cr(ws, r, c); if (typeof v === 'string' && RE_MES.test(v.trim())) { mesTxt = v.trim(); colMes = c; } }
    const marca = RE_MARCA.test(tx(ws, r, cS + 1)) ? tx(ws, r, cS + 1) : null;
    if (mesTxt) {
      const m = mesTxt.match(RE_MES); const nm = MES_LARGO.indexOf(m[1].toLowerCase().replace('setiembre', 'septiembre')) + 1;
      mes = `${m[2]}-${String(nm).padStart(2, '0')}`; enRes = true; ultimoRes = false;
      agregar(sc, { r, tipo: 'mes', mes, colMes, marca }); continue;
    }
    const f = isoDe(cr(ws, r, cF));
    const det = tx(ws, r, cD);
    if (enRes && !f) {
      if (det) { agregar(sc, { r, tipo: 'resumen', mes, det, marca }); ultimoRes = true; continue; }
      if (ultimoRes) enRes = false;
      agregar(sc, { r, tipo: filaVacia(ws, sc, r) ? 'blanco' : 'otro', mes, marca }); continue;
    }
    if (f) { enRes = false; agregar(sc, { r, tipo: 'mov', f, det, mes, marca }); continue; }
    agregar(sc, { r, tipo: filaVacia(ws, sc, r) ? 'blanco' : 'otro', mes, marca });
  }
  sc.ultimo = sc.hr; for (const x of sc.filas) if (x.tipo !== 'blanco' || x.marca) sc.ultimo = x.r;
  // separadores: ¿la hoja deja una fila en blanco entre fechas?
  let cambiosFecha = 0, conBlanco = 0, prev = null;
  for (let i = 0; i < sc.filas.length; i++) { const x = sc.filas[i]; if (x.tipo !== 'mov') continue; if (prev && prev.f !== x.f) { cambiosFecha++; if (sc.filas[i - 1] && sc.filas[i - 1].tipo === 'blanco') conBlanco++; } prev = x; }
  sc.separa = cambiosFecha === 0 ? true : conBlanco / cambiosFecha >= 0.5;
  return sc;
}
function agregar(sc, x) { sc.filas.push(x); sc.porFila.set(x.r, x); }
function filaVacia(ws, sc, r) { const k = sc.cols; for (const c of [k.cF, k.cT, k.cD, k.cDeb, k.cCred]) if (c && cr(ws, r, c) !== null && tx(ws, r, c) !== '') return false; return true; }

// ---------------------------------------------------------------------------
//  Inserción de filas (una sola pasada por hoja)
// ---------------------------------------------------------------------------
function estiloFila(ws, r, maxC) { const out = []; for (let c = 1; c <= maxC; c++) { const x = celda(ws, r, c); out[c] = x ? clonar(x.style) : null; } const row = ws.findRow(r); return { celdas: out, alto: row ? row.height : undefined }; }
function plantillaMov(ws, sc, antesDe, det) {
  // el renglón más parecido de más arriba (mismas primeras palabras); si no hay, el renglón anterior sin color
  const pal = sinAc(det).split(' ').filter(Boolean);
  const movs = sc.filas.filter(x => x.tipo === 'mov' && x.r < antesDe);
  for (const n of [3, 2]) {
    if (pal.length < n) continue;
    const pre = pal.slice(0, n).join(' ');
    const m = [...movs].reverse().slice(0, 4000).find(x => sinAc(x.det).startsWith(pre));
    if (m) return estiloFila(ws, m.r, sc.maxC);
  }
  const base = movs.length ? movs[movs.length - 1] : sc.filas.find(x => x.tipo === 'mov');
  const e = base ? estiloFila(ws, base.r, sc.maxC) : { celdas: [], alto: undefined };
  for (let c = sc.cols.cF; c <= sc.cols.cCred; c++) if (e.celdas[c]) { e.celdas[c].fill = { type: 'pattern', pattern: 'none' }; }
  return e;
}
function plantillaBlanco(ws, sc, cerca) {
  const b = sc.filas.filter(x => x.tipo === 'blanco' && !x.marca).sort((a, z) => Math.abs(a.r - cerca) - Math.abs(z.r - cerca))[0];
  return b ? estiloFila(ws, b.r, sc.maxC) : estiloFila(ws, cerca, sc.maxC);
}

function insertarFilas(ws, sc, inserciones) {
  // inserciones: [{ antes: fila base, orden, filas: [{ estilo, valores: {col: valor} }] }]
  if (!inserciones.length) return new Set();
  const porPos = new Map();
  for (const ins of inserciones) { if (!porPos.has(ins.antes)) porPos.set(ins.antes, []); porPos.get(ins.antes).push(ins); }
  const posiciones = [...porPos.keys()].sort((a, b) => a - b);
  const cuantas = posiciones.map(p => porPos.get(p).sort((a, b) => (a.orden < b.orden ? -1 : a.orden > b.orden ? 1 : 0)).reduce((t, ins) => t + ins.filas.length, 0));
  // 1) referencias de todas las fórmulas de la hoja (antes de mover)
  const acum = []; let t = 0; posiciones.forEach((p, i) => { t += cuantas[i]; acum.push([p, t]); });
  const mapa = (r) => { let d = 0; for (const [p, tt] of acum) { if (r >= p) d = tt; else break; } return r + d; };
  ws.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: false }, c => { const v = c.value; if (esFormula(v) && v.formula) c.value = { formula: moverRefs(v.formula, mapa), result: v.result }; }));
  // filas que quedan insertadas (numeración final)
  const nuevas = new Set(); let off = 0;
  posiciones.forEach((p, i) => { for (let j = 0; j < cuantas[i]; j++) nuevas.add(p + off + j); off += cuantas[i]; });
  // 2) se insertan de abajo hacia arriba para que las posiciones base sigan valiendo
  for (let i = posiciones.length - 1; i >= 0; i--) {
    const p = posiciones[i];
    const filas = porPos.get(p).flatMap(ins => ins.filas);
    ws.spliceRows(p, 0, ...filas.map(() => []));
    filas.forEach((f, j) => {
      const r = p + j, row = ws.getRow(r);
      if (f.estilo) { for (let c = 1; c < f.estilo.celdas.length; c++) if (f.estilo.celdas[c]) row.getCell(c).style = clonar(f.estilo.celdas[c]); if (f.estilo.alto) row.height = f.estilo.alto; }
      for (const [c, v] of Object.entries(f.valores || {})) row.getCell(Number(c)).value = v;
    });
  }
  return nuevas;
}

// Celda de importe: número o fórmula (con su resultado)
function valorImporte(imp, formula) { if (!imp && !formula) return null; return formula ? { formula, result: r2(imp) } : r2(imp); }

function filaMov(sc, m, estilo) {
  const k = sc.cols, val = {};
  val[k.cF] = fechaUTC(m.f);
  if (k.cT && m.tipoOp) val[k.cT] = /^\d+$/.test(m.tipoOp) ? Number(m.tipoOp) : m.tipoOp;
  val[k.cD] = m.det;
  const imp = r2(m.imp);
  if (imp > 0) val[k.cDeb] = valorImporte(imp, m.formula || null);
  if (imp < 0) val[k.cCred] = valorImporte(-imp, m.formula || null);
  if (m.nota) val[k.cM] = m.nota;
  return { estilo, valores: val, mov: m };
}

// ---------------------------------------------------------------------------
//  Aplicar los cambios a una hoja
// ---------------------------------------------------------------------------
function primeraNoBlancaDesde(sc, r) { const i = sc.filas.findIndex(x => x.r >= r); for (let j = i; j >= 0 && j < sc.filas.length; j++) if (sc.filas[j].tipo !== 'blanco') return sc.filas[j].r; return Math.max(r, sc.ultimo + 1); }
function finResumen(sc, rMes) { let fin = rMes; for (const x of sc.filas) { if (x.r <= rMes) continue; if (x.tipo === 'resumen') { fin = x.r; continue; } if (x.tipo === 'blanco' || x.tipo === 'otro') { if (fin > rMes) break; continue; } break; } return fin; }

function planificarBloquesMes(ws, sc, meses) {
  // meses nuevos: encabezado + renglones del mes (copiados del mes anterior) + fila en blanco
  const ins = [];
  const existentes = new Set(sc.filas.filter(x => x.tipo === 'mes').map(x => x.mes));
  for (const M of [...new Set(meses)].sort()) {
    if (existentes.has(M)) continue;
    const anteriores = sc.filas.filter(x => x.tipo === 'mes' && x.mes < M);
    const prevMes = anteriores[anteriores.length - 1];
    if (!prevMes) continue;
    const resPrev = sc.filas.filter(x => x.tipo === 'resumen' && x.mes === prevMes.mes);
    const primera = sc.filas.find(x => x.r > prevMes.r && ((x.tipo === 'mov' && x.f >= M + '-01') || (x.tipo === 'mes' && x.mes > M)));
    const antes = primera ? primera.r : sc.ultimo + 1;
    const filas = [];
    const ant = sc.porFila.get(antes - 1);
    if (ant && ant.tipo !== 'blanco') filas.push({ estilo: plantillaBlanco(ws, sc, antes), valores: {} });
    const [a, m] = M.split('-');
    filas.push({ estilo: estiloFila(ws, prevMes.r, sc.maxC), valores: { [prevMes.colMes]: `${MES_CAP[Number(m) - 1]}-${a}` }, esMes: M });
    for (const x of resPrev) filas.push({ estilo: estiloFila(ws, x.r, sc.maxC), valores: { [sc.cols.cD]: tx(ws, x.r, sc.cols.cD) } });
    filas.push({ estilo: plantillaBlanco(ws, sc, antes), valores: {} });
    ins.push({ antes, orden: '0|' + M, filas, mes: M });
    existentes.add(M);
  }
  return ins;
}

function planificarAltas(ws, sc, altas, bloquesNuevos) {
  const ins = [];
  const nuevosPorMes = new Map(bloquesNuevos.map(b => [b.mes, b]));
  altas.forEach((m, n) => {
    const M = mesDe(m.f);
    const hdr = sc.filas.find(x => x.tipo === 'mes' && x.mes === M);
    let L = null;
    for (const x of sc.filas) if (x.tipo === 'mov' && x.f <= m.f) L = x;
    let antes;
    if (nuevosPorMes.has(M) && (!L || L.r < nuevosPorMes.get(M).antes)) antes = nuevosPorMes.get(M).antes;
    else if (hdr && (!L || L.r < hdr.r)) antes = primeraNoBlancaDesde(sc, finResumen(sc, hdr.r) + 1);
    else if (L) {
      antes = L.r + 1;
      for (;;) { const x = sc.porFila.get(antes); const fm = x && x.marca ? isoDe(x.marca.replace(RE_MARCA, '').trim()) : null; if (x && x.tipo === 'blanco' && fm && fm < m.f) antes++; else break; }
    }
    else { const ultMes = sc.filas.filter(x => x.tipo === 'mes').pop(); antes = ultMes ? primeraNoBlancaDesde(sc, finResumen(sc, ultMes.r) + 1) : sc.ultimo + 1; }
    ins.push({ antes, orden: '1|' + m.f + '|' + String(n).padStart(6, '0'), filas: [filaMov(sc, m, plantillaMov(ws, sc, antes, m.det))] });
  });
  // separadores: fila en blanco entre fechas distintas, como en la hoja
  if (sc.separa) {
    const porPos = new Map();
    for (const i of ins) { if (!porPos.has(i.antes)) porPos.set(i.antes, []); porPos.get(i.antes).push(i); }
    const bloquesPorPos = new Map(bloquesNuevos.map(b => [b.antes, b]));
    for (const [p, lista] of porPos) {
      lista.sort((a, b) => (a.orden < b.orden ? -1 : 1));
      let arriba = bloquesPorPos.has(p) ? { tipo: 'blanco' } : sc.porFila.get(p - 1) || { tipo: 'blanco' };
      for (const i of lista) {
        const m = i.filas[i.filas.length - 1].mov;
        if (arriba.tipo !== 'blanco' && !(arriba.tipo === 'mov' && arriba.f === m.f)) i.filas.unshift({ estilo: plantillaBlanco(ws, sc, p), valores: {} });
        arriba = { tipo: 'mov', f: m.f };
      }
      const abajo = sc.porFila.get(p);
      const ult = lista[lista.length - 1], mu = ult.filas[ult.filas.length - 1].mov;
      if (abajo && abajo.tipo !== 'blanco' && !(abajo.tipo === 'mov' && abajo.f === mu.f)) ult.filas.push({ estilo: plantillaBlanco(ws, sc, p), valores: {} });
    }
  }
  return ins;
}

function buscarMov(ws, sc, q) {
  const cand = sc.filas.filter(x => x.tipo === 'mov' && x.f === q.f);
  const imp = (x) => r2(numDe(cr(ws, x.r, sc.cols.cDeb)) - numDe(cr(ws, x.r, sc.cols.cCred)));
  return cand.find(x => sinAc(x.det) === sinAc(q.det) && Math.abs(imp(x) - r2(q.imp)) < 0.01) || cand.find(x => Math.abs(imp(x) - r2(q.imp)) < 0.01 && sinAc(x.det).slice(0, 12) === sinAc(q.det).slice(0, 12)) || null;
}

function aplicarEdicion(ws, sc, e, inf) {
  const x = buscarMov(ws, sc, e.buscar);
  if (!x) { inf.avisos.push(`${ws.name}: no se encontró el renglón “${e.buscar.det}” del ${fCorta(e.buscar.f)} para corregir el importe.`); return; }
  const k = sc.cols;
  if (e.imp !== undefined && e.imp !== null) {
    const v = r2(e.imp);
    ws.getCell(x.r, k.cDeb).value = v > 0 ? v : null;
    ws.getCell(x.r, k.cCred).value = v < 0 ? -v : null;
  }
  if (e.det) ws.getCell(x.r, k.cD).value = e.det;
  if (e.nota) { const c = ws.getCell(x.r, k.cM); const prev = texto(c); c.value = prev && !RE_MARCA.test(prev) ? prev + ' · ' + e.nota : (RE_MARCA.test(prev) ? prev : e.nota); }
  inf.ediciones++;
}

function aplicarBaja(ws, sc, b, inf) {
  const x = buscarMov(ws, sc, b.buscar);
  if (!x) { inf.avisos.push(`${ws.name}: no se encontró el renglón “${b.buscar.det}” del ${fCorta(b.buscar.f)} para darlo de baja.`); return; }
  const k = sc.cols;
  for (const c of [k.cF, k.cT, k.cD, k.cDeb, k.cCred]) if (c) ws.getCell(x.r, c).value = null;
  inf.bajas++;
}

function aplicarResumen(ws, sc, t, inf) {
  const filas = sc.filas.filter(x => x.tipo === 'resumen' && x.mes === t.mes);
  const x = filas.find(z => sinAc(z.det) === sinAc(t.det));
  if (!x) { inf.avisos.push(`${ws.name}: no está el renglón “${t.det}” de ${t.mes}; el importe no se sumó.`); return; }
  for (const [lado, col] of [['deb', sc.cols.cDeb], ['cred', sc.cols.cCred]]) {
    const v = r2(t[lado] || 0); if (!v) continue;
    const c = ws.getCell(x.r, col), cur = c.value;
    const term = String(v);
    let f;
    if (esFormula(cur) && cur.formula) f = cur.formula + '+' + term;
    else if (typeof cur === 'number') f = String(cur) + '+' + term;
    else if (typeof cur === 'string' && numDe(cur)) f = String(numDe(cur)) + '+' + term;
    else f = term;
    c.value = { formula: f, result: 0 };
    inf.terminos++;
  }
}

function aplicarMarcador(ws, sc, mk, inf) {
  const k = sc.cols;
  let T0 = null;
  for (const x of sc.filas) if (x.tipo === 'mov' && x.f <= mk.f) T0 = x.r;
  const blq = sc.filas.filter(x => x.tipo === 'resumen' && x.mes === mesDe(mk.f));
  if (blq.length && (!T0 || blq[blq.length - 1].r > T0)) T0 = blq[blq.length - 1].r;
  if (!T0) { inf.avisos.push(`${ws.name}: no hay renglones hasta el ${fCorta(mk.f)} para marcar el “Saldo ok”.`); return; }
  const sig = sc.porFila.get(T0 + 1);
  const cSig = celda(ws, T0 + 1, k.cS);
  const T = sig && sig.tipo === 'blanco' && !sig.marca && cSig && esFormula(cSig.value) ? T0 + 1 : T0;
  const etiqueta = `Saldo ok al ${fCorta(mk.f)}`;
  const previas = sc.filas.filter(x => x.marca);
  const cM = ws.getCell(T, k.cM);
  if (previas.length) cM.style = clonar(ws.getCell(previas[previas.length - 1].r, k.cM).style);
  if (!RE_MARCA.test(texto(cM)) || texto(cM) !== etiqueta) cM.value = etiqueta;
  // el cuadro de pendientes por mes (a la derecha del último "Saldo ok") se muda a la fila nueva
  let Rm = null;
  for (const x of previas) { const cx = celda(ws, x.r, k.cM + 1), v = cx ? cx.value : null; if (esFormula(v) && /^SUM\(/i.test(v.formula || '')) Rm = x.r; }
  if (Rm && Rm !== T) {
    const buf = [];
    for (let d = -2; d <= 0; d++) for (let c = k.cM + 1; c <= sc.maxC; c++) { const cel = ws.getCell(Rm + d, c); buf.push([d, c, cel.value, clonar(cel.style)]); }
    for (const [d, c] of buf) { const cel = ws.getCell(Rm + d, c); cel.value = null; cel.style = {}; }
    for (const [d, c, v, st] of buf) { const cel = ws.getCell(T + d, c); cel.value = v; cel.style = st; }
    // saldo empresa del pie (Galicia) apunta al "Saldo ok"
    if (sc.bloque || sc.saldoBanco) for (let r = sc.fin + 1; r <= ws.rowCount; r++) for (let c = 1; c <= sc.maxC; c++) { const cx = celda(ws, r, c), v = cx ? cx.value : null; if (esFormula(v) && new RegExp('^\\+?' + letra(k.cS) + Rm + '$').test(v.formula || '')) ws.getCell(r, c).value = { formula: letra(k.cS) + T, result: v.result }; }
  }
  const j = celda(ws, T, k.cM + 1), jv = j ? j.value : null;
  if (j && esFormula(jv) && /^SUM\(([A-Z]+)\d+:([A-Z]+)\d+\)$/i.test(jv.formula || '')) {
    const colS = jv.formula.match(/^SUM\(([A-Z]+)/i)[1];
    let e = T + 1; for (const x of sc.filas) if (x.tipo === 'mov' && x.r > T && mesDe(x.f) === mesDe(mk.f)) e = x.r;
    j.value = { formula: `SUM(${colS}${T + 1}:${colS}${Math.max(e, T + 1)})`, result: jv.result };
  }
  inf.marcador = T;
}

function aplicarCheques(ws, sc, ch, inf) {
  const k = sc.cols;
  if (sc.saldoBanco && ch.saldoBanco !== undefined && ch.saldoBanco !== null) ws.getCell(sc.saldoBanco, k.cCred).value = r2(ch.saldoBanco);
  if (!sc.bloque) return;
  // filas de datos del bloque: desde la primera con fecha hasta la última antes del TOTAL
  let total = null; const datos = [];
  for (let r = sc.bloque.hdr + 1; r <= ws.rowCount; r++) {
    let t = ''; for (let c = 1; c <= Math.min(sc.maxC, 12); c++) t += ' ' + tx(ws, r, c);
    if (/\bTOTAL\b/i.test(t)) { total = r; break; }
    if (isoDe(cr(ws, r, k.cF))) datos.push(r);
  }
  if (!total) { inf.avisos.push(`${ws.name}: no se encontró el TOTAL del bloque de cheques.`); return; }
  const ini = datos.length ? datos[0] : sc.bloque.hdr + 2, finD = datos.length ? datos[datos.length - 1] : ini - 1;
  const estDato = datos.length ? estiloFila(ws, datos.find(r => !/VENCIDO/i.test(tx(ws, r, k.cS))) || datos[0], sc.maxC) : estiloFila(ws, ini, sc.maxC);
  const vencRow = datos.find(r => /VENCIDO/i.test(tx(ws, r, k.cS)));
  const estVenc = vencRow ? clonar(celda(ws, vencRow, k.cS).style) : null;
  const lista = [...ch.lista].sort((a, b) => a.f.localeCompare(b.f) || String(a.nro).localeCompare(String(b.nro)));
  const n0 = datos.length ? finD - ini + 1 : 0, n1 = lista.length;
  if (n1 !== n0) {
    const p = ini + Math.min(n0, n1);
    const delta = n1 - n0;
    const mapa = delta > 0 ? (r) => (r >= p ? r + delta : r) : (r) => (r >= p - delta ? r + delta : r);
    ws.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: false }, c => { const v = c.value; if (esFormula(v) && v.formula) c.value = { formula: moverRefs(v.formula, mapa), result: v.result }; }));
    if (delta > 0) ws.spliceRows(p, 0, ...Array.from({ length: delta }, () => []));
    else ws.spliceRows(p, -delta);
  }
  lista.forEach((x, i) => {
    const r = ini + i, row = ws.getRow(r);
    for (let c = 1; c < estDato.celdas.length; c++) if (estDato.celdas[c]) row.getCell(c).style = clonar(estDato.celdas[c]);
    for (let c = 1; c <= sc.maxC; c++) row.getCell(c).value = null;
    row.getCell(k.cF).value = fechaUTC(x.f);
    if (k.cT) row.getCell(k.cT).value = /^\d+$/.test(String(x.nro)) ? Number(x.nro) : x.nro;
    row.getCell(k.cD).value = x.benef;
    row.getCell(k.cCred).value = r2(x.imp);
    if (x.vencido) { row.getCell(k.cS).value = 'VENCIDO'; if (estVenc) row.getCell(k.cS).style = clonar(estVenc); }
  });
  const totalR = total + (n1 - n0);
  const tc = ws.getCell(totalR, k.cCred);
  const colC = letra(k.cCred);
  tc.value = { formula: n1 ? `SUM(${colC}${ini}:${colC}${ini + n1 - 1})` : '0', result: r2(lista.reduce((a, x) => a + x.imp, 0)) };
  inf.cheques = n1;
}

function contarRotas(ws, sc) {
  const k = sc.cols, S = letra(k.cS), D = letra(k.cDeb), C = letra(k.cCred); let n = 0;
  const re = new RegExp(`^\\+?\\$?${S}\\$?(\\d+)\\+\\$?${D}\\$?(\\d+)-\\$?${C}\\$?(\\d+)$`);
  for (let r = sc.hr + 1; r <= sc.fin; r++) { const x = celda(ws, r, k.cS), v = x ? x.value : null; if (!esFormula(v)) continue; const m = (v.formula || '').match(re); if (m && (Number(m[1]) !== r - 1 || Number(m[2]) !== r || Number(m[3]) !== r)) n++; }
  return n;
}
// Saldo corrido: cada renglón = saldo anterior + débito − crédito (también arregla las fórmulas que apuntaban a otra fila)
function arreglarSaldo(ws, sc, inf, nuevas) {
  const k = sc.cols, S = letra(k.cS), D = letra(k.cDeb), C = letra(k.cCred);
  const re = new RegExp(`^\\+?\\$?${S}\\$?\\d+\\+\\$?${D}\\$?\\d+-\\$?${C}\\$?\\d+$`);
  for (let r = sc.hr + 1; r <= sc.fin; r++) {
    const c0 = celda(ws, r, k.cS), v = c0 ? c0.value : null; const c = c0 || { set value(x) { ws.getCell(r, k.cS).value = x; } };
    const bien = `+${S}${r - 1}+${D}${r}-${C}${r}`;
    if (esFormula(v) && re.test(v.formula || '')) { if (v.formula.replace(/\$/g, '').replace(/^\+/, '') !== bien.slice(1)) { c.value = { formula: bien, result: v.result }; inf.saldoArreglado++; } }
    else if (v == null && nuevas && nuevas.has(r)) {
      const ca = celda(ws, r - 1, k.cS), arriba = ca ? ca.value : null;
      if (esFormula(arriba) && re.test(arriba.formula || '')) { c.value = { formula: bien, result: 0 }; }
    }
  }
}

// Recalcula los resultados de las fórmulas simples (para que la app lea los saldos sin abrir Excel)
function recalcular(ws) {
  const memo = new Map(), enCurso = new Set();
  const valor = (dir) => {
    if (memo.has(dir)) return memo.get(dir);
    const m = dir.match(/^([A-Z]+)(\d+)$/); const c = m ? celda(ws, Number(m[2]), numCol(m[1])) : null;
    if (!c) { memo.set(dir, 0); return 0; }
    const v = c.value;
    if (esFormula(v)) {
      if (enCurso.has(dir)) return numDe(v.result);
      enCurso.add(dir);
      const x = evaluar(v.formula || c.formula, valor);
      enCurso.delete(dir);
      const res = x === null ? numDe(v.result) : x;
      if (x !== null) c.value = { formula: v.formula || c.formula, result: res };
      memo.set(dir, res); return res;
    }
    const n = numDe(crudo(c)); memo.set(dir, n); return n;
  };
  ws.eachRow({ includeEmpty: false }, (row, r) => row.eachCell({ includeEmpty: false }, (c) => { if (esFormula(c.value)) valor(c.address); }));
}

// ---------------------------------------------------------------------------
//  API
// ---------------------------------------------------------------------------
async function abrir(buf) {
  const wb = new (EJ().Workbook)();
  await wb.xlsx.load(buf);
  normalizar(wb);
  return wb;
}
// cambios: [{ tipo: 'alta'|'edicion'|'baja'|'resumen'|'marcador'|'cheques', hoja, ... }] (en orden)
function aplicar(wb, cambios, opc = {}) {
  const informe = { hojas: {}, avisos: [] };
  const corte = opc.corte || new Date().toISOString().slice(0, 10);
  const porHoja = new Map();
  for (const c of cambios) { if (!porHoja.has(c.hoja)) porHoja.set(c.hoja, []); porHoja.get(c.hoja).push(c); }
  const hojas = opc.todas ? wb.worksheets.map(w => w.name) : [...porHoja.keys()];
  for (const nombre of hojas) {
    const ws = wb.getWorksheet(nombre);
    const lista = porHoja.get(nombre) || [];
    if (!ws) { if (lista.length) informe.avisos.push(`No está la hoja “${nombre}” en el archivo.`); continue; }
    let sc = escanear(ws);
    if (!sc) { if (lista.length) informe.avisos.push(`La hoja “${nombre}” no tiene el encabezado Fecha / Detalle.`); continue; }
    const rotas = contarRotas(ws, sc);
    const inf = { rotas, altas: 0, ediciones: 0, bajas: 0, terminos: 0, saldoArreglado: 0, marcador: null, cheques: null, avisos: informe.avisos };
    const altas = lista.filter(c => c.tipo === 'alta');
    const res = lista.filter(c => c.tipo === 'resumen');
    // meses nuevos: los que ya empezaron (hasta la fecha de corte) y tienen renglones o importes del mes
    const meses = [...res.map(t => t.mes), ...altas.filter(a => mesDe(a.f) <= mesDe(corte)).map(a => mesDe(a.f))];
    const bloques = planificarBloquesMes(ws, sc, meses);
    const ins = [...bloques, ...planificarAltas(ws, sc, altas, bloques)];
    let nuevas = new Set();
    if (ins.length) { nuevas = insertarFilas(ws, sc, ins); inf.altas = altas.length; sc = escanear(ws); }
    for (const c of lista) {
      if (c.tipo === 'edicion') aplicarEdicion(ws, sc, c, inf);
      else if (c.tipo === 'baja') aplicarBaja(ws, sc, c, inf);
      else if (c.tipo === 'resumen') aplicarResumen(ws, sc, c, inf);
    }
    const chq = lista.filter(c => c.tipo === 'cheques').pop();
    const mk = lista.filter(c => c.tipo === 'marcador').pop();
    if (mk) aplicarMarcador(ws, sc, mk, inf);
    if (chq) { aplicarCheques(ws, sc, chq, inf); sc = escanear(ws); }
    arreglarSaldo(ws, sc, inf, nuevas);
    recalcular(ws);
    delete inf.avisos;
    informe.hojas[nombre] = inf;
  }
  wb.calcProperties = Object.assign({}, wb.calcProperties, { fullCalcOnLoad: true });
  return informe;
}
async function aBuffer(wb) { return new Uint8Array(await wb.xlsx.writeBuffer()); }

// Saldos al último "Saldo ok" de cada hoja (para controlar una importación)
function resumenHojas(wb) {
  const out = {};
  wb.eachSheet(ws => {
    const sc = escanear(ws); if (!sc) return;
    const marcas = sc.filas.filter(x => x.marca);
    const ult = marcas[marcas.length - 1];
    const movs = sc.filas.filter(x => x.tipo === 'mov');
    out[ws.name] = { renglones: movs.length, ultimo: ult ? { fecha: isoDe(ult.marca.replace(RE_MARCA, '').trim()), saldo: numDe(cr(ws, ult.r, sc.cols.cS)) } : null, desde: movs.length ? movs[0].f : null, hasta: movs.length ? movs.reduce((a, x) => (x.f > a ? x.f : a), movs[0].f) : null };
  });
  return out;
}

const Libro = { abrir, aplicar, aBuffer, resumenHojas, escanear, leerImporte, evaluar, moverRefs, isoDe };
if (typeof module === 'object' && module.exports) module.exports = Libro;
else raiz.Libro = Libro;
})(typeof window !== 'undefined' ? window : globalThis);
