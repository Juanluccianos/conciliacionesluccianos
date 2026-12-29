/* =============================================================================
 *  Conciliaciones bancarias — Lucciano's · MOTOR
 *  Lee los archivos (extractos, archivo de tesorería, bajadas del sistema) y concilia la semana.
 *  Todo corre en el navegador: los archivos no se suben a ningún lado; al Worker va solo el resultado.
 *  Se usa igual en Node para las pruebas (module.exports).
 * ============================================================================= */
(function (raiz) {
'use strict';
const XL = () => raiz.XLSX || (typeof require === 'function' ? require('xlsx') : null);

// ---------------------------------------------------------------------------
//  Cuentas de Argentina: hoja del archivo de tesorería y cómo se reconoce cada extracto
// ---------------------------------------------------------------------------
const CUENTAS = [
  { id: 'galicia', nombre: 'Galicia $', hoja: 'Galicia', banco: 'Banco Galicia', moneda: 'ARS', cheques: true },
  { id: 'galicia_usd', nombre: 'Galicia USD', hoja: 'Galicia USD', banco: 'Banco Galicia', moneda: 'USD' },
  { id: 'bbva', nombre: 'BBVA $', hoja: 'BBVA', banco: 'BBVA', moneda: 'ARS', nro: ['214-010375/9'] },
  { id: 'bbva_usd', nombre: 'BBVA USD', hoja: 'BBVA USD', banco: 'BBVA', moneda: 'USD' },
  { id: 'macro', nombre: 'Macro $', hoja: 'Macro', banco: 'Banco Macro', moneda: 'ARS', nro: ['330209420940215'] },
  { id: 'macro_usd', nombre: 'Macro USD', hoja: 'Macro USD', banco: 'Banco Macro', moneda: 'USD', nro: ['268409589797040'] },
  { id: 'nacion', nombre: 'Nación $', hoja: 'Nación', banco: 'Banco Nación', moneda: 'ARS' },
  { id: 'bapro', nombre: 'Provincia $', hoja: 'Bapro', banco: 'Banco Provincia', moneda: 'ARS', nro: ['4200-53665/5'] },
  { id: 'bapro_dni', nombre: 'Provincia Cuenta DNI', hoja: 'Bapro DNI', banco: 'Banco Provincia', moneda: 'ARS', nro: ['4200-589350/0'] },
  { id: 'bapro_usd', nombre: 'Provincia USD', hoja: 'Bapro USD', banco: 'Banco Provincia', moneda: 'USD', nro: ['4200-536655'] },
  { id: 'santander', nombre: 'Santander $', hoja: 'Santander', banco: 'Santander', moneda: 'ARS', nro: ['212-007727/5'] },
  { id: 'mp', nombre: 'Mercado Pago', hoja: 'Mercado P.', banco: 'Mercado Pago', moneda: 'ARS' },
];
const cuentaPorId = (id) => CUENTAS.find(c => c.id === id);

// ---------------------------------------------------------------------------
//  Utilidades
// ---------------------------------------------------------------------------
const cent = (n) => Math.round((Number(n) || 0) * 100);
const r2 = (n) => cent(n) / 100;
const sinAc = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const MES_TXT = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };
const MES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const sumarDias = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);

function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  let s = String(v).trim();
  if (!s) return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[$\s]|US\$|U\$S/gi, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
}
function fecha(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    const d = XL().SSF.parse_date_code(v);
    return d ? iso(d.y, d.m, d.d) : null;
  }
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/))) return iso(+m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2})$/))) return iso(2000 + +m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[-/ ]([a-záéíóú]{3})[a-záéíóú]*[-/ ](\d{4})/i)) && MES_TXT[sinAc(m[2]).toLowerCase().slice(0, 3)]) return iso(+m[3], MES_TXT[sinAc(m[2]).toLowerCase().slice(0, 3)], +m[1]);
  return null;
}
function textoDe(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^\uFEFF/, ''); }
  catch (e) { return new TextDecoder('windows-1252').decode(u8); }
}
const esTexto = (u8) => { const n = Math.min(u8.length, 2000); let raros = 0; for (let i = 0; i < n; i++) { const b = u8[i]; if (b === 0) return false; if (b < 9 || (b > 13 && b < 32)) raros++; } return raros < 5; };
function filasDe(ws) { return XL().utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }); }
const celda = (ws, r, c) => ws[XL().utils.encode_cell({ r, c })];

// ---------------------------------------------------------------------------
//  Reconocer un archivo
// ---------------------------------------------------------------------------
function leerArchivo(nombre, buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const ext = (nombre.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  if (['pdf', 'tif', 'tiff', 'jpg', 'jpeg', 'png'].includes(ext)) return { tipo: 'liquidacion', nombre };
  let wb = null, txt = null;
  if (esTexto(u8)) {
    txt = textoDe(u8);
    if (/^Fecha;Descripci/i.test(txt)) return { tipo: 'banco', parser: 'galicia', cuenta: /usd|dolar|u\$s|dls/i.test(nombre) ? 'galicia_usd' : 'galicia', nombre, txt };
    if (/Cuenta corriente en (Pesos|D[oó]lares) Nro\./i.test(txt) && !/<table/i.test(txt)) return { tipo: 'banco', parser: 'santander', cuenta: /D[oó]lares/i.test(txt) ? null : 'santander', nombre, txt };
    if (/<table|<html/i.test(txt)) wb = XL().read(txt, { type: 'string', raw: true });
  }
  if (!wb) wb = XL().read(u8, { type: 'array', cellFormula: true, cellDates: false, cellNF: false, cellStyles: false });
  const hojas = wb.SheetNames;
  const primeras = filasDe(wb.Sheets[hojas[0]]).slice(0, 12).map(f => (f || []).map(x => x == null ? '' : String(x)).join(' | ')).join('\n');
  if (hojas.includes('Galicia') && hojas.includes('BBVA') && hojas.includes('Macro')) return { tipo: 'archivo', nombre, wb };
  if (hojas.includes('Movimientos Históricos')) {
    const cta = String((filasDe(wb.Sheets['Movimientos Históricos'])[1] || [])[1] || '');
    return { tipo: 'banco', parser: 'bbva', cuenta: /U\$S|USD|DOL/i.test(cta) ? 'bbva_usd' : 'bbva', nombre, wb };
  }
  if (/INITIAL_BALANCE/.test(primeras)) return { tipo: 'banco', parser: 'mp', cuenta: 'mp', nombre, wb };
  if (/Banco Naci[oó]n/i.test(primeras)) return { tipo: 'banco', parser: 'nacion', cuenta: 'nacion', nombre, wb };
  if (/Detalle de Movimientos/i.test(primeras)) {
    const m = primeras.match(/Cuenta:\s*([\d-]+\/?\d*)/i); const n = m ? m[1] : '';
    const c = CUENTAS.find(x => (x.nro || []).some(k => n.replace(/^0+/, '') === k || n.includes(k.split('/')[0].split('-').pop())));
    return { tipo: 'banco', parser: 'bapro', cuenta: c ? c.id : null, nombre, wb, nroCuenta: n };
  }
  if (/[UÚ]ltimos Movimientos/i.test(primeras) && /Moneda/i.test(primeras)) {
    return { tipo: 'banco', parser: 'macro', cuenta: /DOLAR/i.test(primeras) ? 'macro_usd' : 'macro', nombre, wb };
  }
  if (/Nro\. Orden/i.test(primeras)) return { tipo: 'pagos', nombre, wb };
  if (/Nro\. Rec\./i.test(primeras)) return { tipo: 'recibos', nombre, wb };
  if (/Cheques de Terceros|cheques en cartera/i.test(primeras)) return { tipo: 'cartera', nombre, wb };
  if (/Datos del cheque/i.test(primeras) || /N[ºo°] de cheque/i.test(primeras)) return { tipo: 'emitidos', nombre, wb };
  return { tipo: 'desconocido', nombre };
}

// ---------------------------------------------------------------------------
//  Extractos: cada parser devuelve movimientos en el orden del archivo, con el saldo después de cada uno
//  cuando el banco lo informa. orden: 'desc' (lo último arriba) o 'asc'.
// ---------------------------------------------------------------------------
const PARSERS = {
  bbva(a) {
    const f = filasDe(a.wb.Sheets['Movimientos Históricos']);
    const h = f.findIndex(r => r && String(r[0]).trim() === 'Fecha');
    const movs = [];
    for (const r of f.slice(h + 1)) {
      const fe = fecha(r && r[0]); if (!fe) continue;
      const sd = String(r[9] || '').match(/Saldo Disponible:\s*([-\d.,]+)/);
      movs.push({ f: fe, c: String(r[2] || '').trim(), cod: String(r[3] ?? '').trim(), i: r2(num(r[6]) + num(r[7])), d: [r[8], r[5]].filter(Boolean).join(' · '), s: sd ? num(sd[1]) : null });
    }
    return { movs, orden: 'desc' };
  },
  macro(a) {
    const f = filasDe(a.wb.Sheets[a.wb.SheetNames[0]]);
    const h = f.findIndex(r => r && String(r[0]).trim() === 'Fecha');
    const cI = (f[h] || []).findIndex(x => String(x || '').trim() === 'Importe'), cS = (f[h] || []).findIndex(x => String(x || '').trim() === 'Saldo');
    const cC = (f[h] || []).findIndex(x => String(x || '').trim() === 'Concepto'), cR = (f[h] || []).findIndex(x => /Referencia/.test(String(x || '')));
    const cK = (f[h] || []).findIndex(x => String(x || '').trim() === 'Causal');
    const movs = [];
    for (const r of f.slice(h + 1)) {
      const fe = fecha(r && r[0]); if (!fe) continue;
      movs.push({ f: fe, c: String(r[cC] || '').trim(), cod: String(r[cK] ?? '').trim(), i: r2(num(r[cI])), d: String(r[cR] ?? ''), s: num(r[cS]) });
    }
    return { movs, orden: 'desc' };
  },
  nacion(a) {
    const f = filasDe(a.wb.Sheets[a.wb.SheetNames[0]]);
    const h = f.findIndex(r => r && String(r[0]).trim() === 'Fecha');
    const movs = [];
    for (const r of f.slice(h + 1)) {
      const fe = fecha(r && r[0]); if (!fe) continue;
      movs.push({ f: fe, c: String(r[2] || '').trim(), cod: '', i: r2(num(r[3])), d: String(r[1] ?? ''), s: num(r[4]) });
    }
    return { movs, orden: 'desc' };
  },
  bapro(a) {
    const f = filasDe(a.wb.Sheets[a.wb.SheetNames[0]]);
    const h = f.findIndex(r => r && r.some(x => String(x || '').trim() === 'Fecha') && r.some(x => /Descripci/.test(String(x || ''))));
    const cF = f[h].findIndex(x => String(x || '').trim() === 'Fecha');
    const movs = [];
    for (const r of f.slice(h + 1)) {
      const fe = fecha(r && r[cF]); if (!fe) continue;
      movs.push({ f: fe, c: String(r[cF + 1] || '').trim(), cod: '', i: r2(num(r[cF + 2])), d: '', s: num(r[cF + 3]) });
    }
    return { movs, orden: 'desc' };
  },
  mp(a) {
    const f = filasDe(a.wb.Sheets[a.wb.SheetNames[0]]);
    const h = f.findIndex(r => r && String(r[0]).trim() === 'RELEASE_DATE');
    const movs = [];
    for (const r of f.slice(h + 1)) {
      const fe = fecha(r && r[0]); if (!fe) continue;
      movs.push({ f: fe, c: String(r[1] || '').trim(), cod: '', i: r2(num(r[3])), d: String(r[2] ?? ''), s: num(r[4]) });
    }
    return { movs, orden: 'asc' };
  },
  galicia(a) {
    const lineas = a.txt.split(/\r?\n/).filter(Boolean);
    const cab = lineas[0].split(';');
    const k = (n) => cab.findIndex(x => sinAc(x) === sinAc(n));
    const iF = k('Fecha'), iD = k('Descripción'), iDb = k('Débitos'), iCr = k('Créditos'), iG = k('Grupo de Conceptos'), iC = k('Concepto'), iCmp = k('Numero de Comprobante'), iL1 = k('Leyenda Adicional1'), iL2 = k('Leyenda Adicional2'), iS = k('Saldo');
    const movs = [];
    for (const l of lineas.slice(1)) {
      const r = l.split(';'); const fe = fecha(r[iF]); if (!fe) continue;
      movs.push({ f: fe, c: String(r[iD] || '').trim().replace(/\s+/g, ' '), cod: String(r[iC] || '').trim(), i: r2(num(r[iCr]) - num(r[iDb])), d: [r[iG], r[iL1], r[iL2]].filter(x => x && x.trim()).join(' · '), comp: r[iCmp], s: num(r[iS]) });
    }
    return { movs, orden: 'asc' };
  },
  santander(a) {
    const lineas = a.txt.split(/\r?\n/);
    const h = lineas.findIndex(l => /^Fecha\t/.test(l));
    const movs = [];
    for (const l of lineas.slice(h + 1)) {
      const r = l.split('\t'); const fe = fecha(r[0]); if (!fe) continue;
      movs.push({ f: fe, c: String(r[5] || '').trim().replace(/\s+/g, ' '), cod: String(r[3] || ''), i: r2(num(r[6])), d: String(r[4] || ''), s: num(r[7]) });
    }
    return { movs, orden: 'desc' };
  },
};
function leerExtracto(a, desde, hasta) {
  const { movs, orden } = PARSERS[a.parser](a);
  // saldo al final de cada día: el del último movimiento del día
  const finDia = {};
  const enOrden = orden === 'desc' ? [...movs].reverse() : movs;
  for (const m of enOrden) if (m.s !== null && m.s !== undefined && !(orden === 'desc' && a.parser === 'bbva' && finDia[m.f] !== undefined)) finDia[m.f] = m.s;
  if (a.parser === 'bbva') { for (const m of movs) if (m.s !== null && finDia[m.f] === undefined) finDia[m.f] = m.s; }
  const semana = enOrden.filter(m => m.f >= desde && m.f <= hasta);
  const dias = Object.keys(finDia).filter(d => d <= hasta).sort();
  let saldoFin = dias.length ? finDia[dias[dias.length - 1]] : null;
  // si el último día con saldo es anterior a "hasta", se suman los movimientos posteriores (no debería pasar)
  if (saldoFin !== null) { const ult = dias[dias.length - 1]; saldoFin = r2(saldoFin + semana.filter(m => m.f > ult).reduce((x, m) => x + m.i, 0)); }
  const saldoIni = saldoFin === null ? null : r2(saldoFin - semana.reduce((x, m) => x + m.i, 0));
  const fechas = movs.map(m => m.f).sort();
  return { movs: semana.map(({ s, ...m }) => m), saldoIni, saldoFin, primera: fechas[0], ultima: fechas[fechas.length - 1], total: movs.length };
}

// ---------------------------------------------------------------------------
//  Archivo de tesorería: renglones, resumen del mes, "Saldo ok", cheques pendientes y compromisos
// ---------------------------------------------------------------------------
const RE_MES = /^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)-(\d{4})$/i;
function leerHoja(wb, hoja) {
  const ws = wb.Sheets[hoja]; if (!ws) return null;
  const f = filasDe(ws);
  let hr = -1, cols = {};
  for (let r = 0; r < Math.min(10, f.length); r++) {
    const fila = (f[r] || []).map(x => sinAc(x));
    if (fila.includes('FECHA') && fila.includes('DETALLE')) { hr = r; fila.forEach((x, i) => { if (x) cols[x] = i; }); break; }
  }
  if (hr < 0) return null;
  const cF = cols['FECHA'], cT = cols['TIPO OP.'] ?? cols['TIPO OP'] ?? null, cD = cols['DETALLE'];
  const cDeb = cols['DEBITO'] ?? cD + 1, cCred = cols['CREDITO'] ?? cD + 2, cS = cols['SALDO'] ?? cD + 3;
  const out = { hoja, cols: { cF, cT, cD, cDeb, cCred, cS }, filas: [], resumen: {}, marcadores: [], bloque: null, saldoBancoBloque: null };
  let mesActivo = null, enResumen = false, finRenglones = f.length;
  for (let r = hr + 1; r < f.length; r++) {
    const fila = f[r] || [];
    const det = fila[cD] == null ? '' : String(fila[cD]).trim();
    const texto = fila.map(x => x == null ? '' : String(x)).join(' ');
    if (/cheques pendientes de acreditaci/i.test(texto)) { finRenglones = r; out.bloque = []; for (let b = r + 1; b < f.length; b++) { const fb = f[b] || []; const fe = fecha(fb[cF]); if (/TOTAL/i.test(fb.map(x => x == null ? '' : String(x)).join(' '))) break; if (!fe) continue; out.bloque.push({ r: b + 1, f: fe, nro: String(fb[cT] ?? '').trim(), benef: String(fb[cD] ?? '').trim(), imp: r2(num(fb[cCred]) || num(fb[cDeb])), vencido: /VENCIDO/i.test(String(fb[cS] ?? '')) }); } break; }
    if (/^SALDO BANCO/i.test(det)) { out.saldoBancoBloque = num(fila[cCred]) || num(fila[cDeb]); if (finRenglones === f.length) finRenglones = r; continue; }
    // encabezado de mes
    let mesTxt = null;
    for (let c = 0; c <= Math.max(cF, 3); c++) { const v = fila[c]; if (typeof v === 'string' && RE_MES.test(v.trim())) mesTxt = v.trim(); }
    if (mesTxt) {
      const m = mesTxt.match(RE_MES); const nm = MES_LARGO.indexOf(m[1].toLowerCase().replace('setiembre', 'septiembre')) + 1;
      mesActivo = `${m[2]}-${String(nm).padStart(2, '0')}`; enResumen = true; out.resumen[mesActivo] = []; continue;
    }
    // marcador "Saldo ok al dd-mm-aaaa"
    for (let c = cS + 1; c < fila.length; c++) {
      const v = fila[c];
      if (typeof v === 'string' && /^Saldo ok al/i.test(v.trim())) { const fe = fecha(v.trim().replace(/^Saldo ok al\s*/i, '')); const cs = celda(ws, r, cS); out.marcadores.push({ r: r + 1, f: fe, saldo: cs && typeof cs.v === 'number' ? r2(cs.v) : null }); }
    }
    const fe = fecha(fila[cF]);
    if (enResumen && !fe) {
      if (det) {
        const cd = celda(ws, r, cDeb), cc = celda(ws, r, cCred);
        out.resumen[mesActivo].push({ r: r + 1, det, fDeb: cd ? (cd.f ? '=' + cd.f : (cd.v ?? '')) : '', fCred: cc ? (cc.f ? '=' + cc.f : (cc.v ?? '')) : '', vDeb: cd && typeof cd.v === 'number' ? cd.v : 0, vCred: cc && typeof cc.v === 'number' ? cc.v : 0 });
        continue;
      }
      if (out.resumen[mesActivo].length) enResumen = false;
      continue;
    }
    if (fe) {
      enResumen = false;
      const deb = num(fila[cDeb]), cred = num(fila[cCred]);
      if (!deb && !cred && !det) continue;
      out.filas.push({ r: r + 1, f: fe, tipo: cT !== null && fila[cT] != null ? String(fila[cT]).trim() : '', det, deb: r2(deb), cred: r2(cred), imp: r2(deb - cred), nota: fila[cS + 1] != null && !/^Saldo ok/i.test(String(fila[cS + 1])) ? String(fila[cS + 1]).trim() : '', mes: mesActivo });
    }
  }
  out.filas = out.filas.filter(x => x.r <= finRenglones);
  return out;
}

// ---------------------------------------------------------------------------
//  Reglas: conceptos chicos que se suman en los renglones del mes
// ---------------------------------------------------------------------------
const REGLAS = [
  ['COMEX_SUELTO', /CEXT|OPERACIONES DIVERSAS/],
  ['CARGOS', /CARGO A COMERCIOS/],
  ['TARJETAS', /PAYWAY|PAGO PCT|PCT LUCCIANOS|PCT FRANCHRIS|AMERICAN EXPRESS|TARJETA NARANJA|CR LIQ (VISA|MASTER)|LIQ\. VISA|PAGOS A COMERCIOS|^PAGO CON TRANSFERENCIA|DEVOL\. PAGO CON TRANSFER|CR DEBIN RED LINK|AJUSTE RED LINK|C BE TR O\/BCO-DIS TIT|ENTRADA DE DINERO|CR\.DEBIN|DB\.DEBIN|LIQUIDACION DE DINERO|AJUSTE TRANSF INMEDIATA|^TRANSF DE .* PCT|TRANSFERENCIA PEI|DEVOLUCION PEI|SNP PAGO A PROVEEDORES|DEB LIQ MASTERCARD|^DEVOLUCION DE PAGO/],
  ['IMP', /25413|25\.4|IMPUESTO LEY|GRAVAMEN LEY|IMPUESTO (DEBITO|CREDITO)|IBTC|^PAGO DE IMPUESTO|IMP\. (DEB|CRE)\. LEY|REV\. IMP/],
  ['IIBB_TUC', /TUCUMAN/],
  ['IIBB', /SIRCREB|REG REC SIRC|ING\. BRUTOS|INGRESOS BRUTOS/],
  ['IVA_COMEX', /GP-IVA TASA|COMERCIO EXT IVA$/],
  ['PERCEP_IVA_COMEX', /GP-PERCEP|COMERCIO EXT IVA\.PERCEP/],
  ['COM_COMEX', /GP-COM\.TRANS|GP-GASTOS|COMERCIO EXT GASTOS|GP-COMISION/],
  ['PERCEP_IIBB', /PERCEPCION IIBB|PERC\.? ?IIBB|CONCEPTO IIBB/],
  ['PERCEP_IVA', /PERCEP/],
  ['IVA', /IVA BASE|IVA BASICO|I\.V\.A|IVA TASA GENERAL|^IVA$/],
  ['COM', /COMISI|COMIS\.|COM TRANSFE|COM\. GESTION|COM\. DEPOSITO/],
  ['SELLOS', /SELLOS/],
  ['RENDIMIENTOS', /^RENDIMIENTOS/],
];
const RE_SEGUROS = /SEG|SANCOR|MERCANTIL|PATRO|EXPERTA|ZURICH|ALLIANZ|SURA|SWISS|RIVADAVIA/;
function categoria(m) {
  const u = sinAc(m.c);
  if (/^DEB\. AUTOM\. DE SERV/.test(u) && RE_SEGUROS.test(sinAc(m.d))) return 'SEGUROS';
  for (const [k, re] of REGLAS) if (re.test(u)) return k === 'COMEX_SUELTO' ? null : k;
  return null;
}
const NOMBRE_CAT = { TARJETAS: 'Acreditaciones de tarjetas', CARGOS: 'Cargos a comercios', IMP: 'Impuesto a los débitos y créditos', IIBB_TUC: 'Retenciones IIBB Tucumán', IIBB: 'Retenciones IIBB', IVA_COMEX: 'IVA comex', PERCEP_IVA_COMEX: 'Percepción IVA comex', COM_COMEX: 'Comisiones comex', PERCEP_IIBB: 'Percepción IIBB', PERCEP_IVA: 'Percepción IVA', IVA: 'IVA', COM: 'Comisiones bancarias', SELLOS: 'Sellos', RENDIMIENTOS: 'Rendimientos', SEGUROS: 'Seguros' };
// Renglón del resumen del mes que corresponde a cada concepto (por las palabras del renglón)
function renglonDe(cat, resumen) {
  const R = (resumen || []).map(x => ({ ...x, u: sinAc(x.det) }));
  const busca = (ok, no = []) => R.find(x => ok.every(p => typeof p === 'string' ? x.u.includes(p) : p.test(x.u)) && !no.some(p => x.u.includes(p)));
  switch (cat) {
    case 'TARJETAS': return busca(['TARJETA']);
    case 'CARGOS': return busca(['CARGOS A COMERCIOS']) || busca(['TARJETA']);
    case 'IMP': return busca([/IMP\.? DE[BV]/]) || busca(['IMP', 'CRED'], ['PERCEP']);
    case 'IIBB_TUC': return busca(['TUC']);
    case 'IIBB': return busca(['RETEN', 'IIBB'], ['TUC']);
    case 'PERCEP_IIBB': return busca(['PERCEP', 'IIBB'], ['TUC']);
    case 'IVA': return busca(['IVA'], ['COMEX', 'PERCEP', 'RETENC']);
    case 'PERCEP_IVA': return busca(['PERCEP', 'IVA'], ['COMEX']);
    case 'IVA_COMEX': return busca(['IVA', 'COMEX'], ['PERCEP']);
    case 'PERCEP_IVA_COMEX': return busca(['PERCEP', 'COMEX']);
    case 'COM_COMEX': return busca([/^(GASTOS Y )?COMISIONES/, 'COMEX']);
    case 'COM': return busca([/^(GASTOS Y )?COMISIONES/], ['COMEX']);
    case 'SELLOS': return busca(['SELLO']);
    case 'RENDIMIENTOS': return busca(['RENDIM']);
    case 'SEGUROS': return busca(['SEGURO']);
    default: return null;
  }
}
// Categorías de un split de comex (para abrir una diferencia con la liquidación)
const CATS_COMEX = ['COM_COMEX', 'IVA_COMEX', 'PERCEP_IVA_COMEX', 'COM', 'IVA', 'PERCEP_IVA', 'IMP', 'SELLOS'];

// ---------------------------------------------------------------------------
//  Combinaciones que suman exacto (hasta 4 elementos, con poda)
// ---------------------------------------------------------------------------
function buscarSuma(items, objetivo, max = 4) {
  const xs = items.slice(0, 26).map((x, k) => ({ x, c: cent(x.imp ?? x.i), k }));
  const obj = cent(objetivo); const out = [];
  const signo = Math.sign(obj);
  const cand = xs.filter(z => Math.sign(z.c) === signo && Math.abs(z.c) <= Math.abs(obj)).sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
  (function rec(i, suma, elegidos) {
    if (out.length) return;
    if (suma === obj && elegidos.length >= 2) { out.push(elegidos.slice()); return; }
    if (elegidos.length >= max) return;
    for (let j = i; j < cand.length; j++) {
      const s = suma + cand[j].c;
      if (Math.abs(s) > Math.abs(obj)) continue;
      elegidos.push(cand[j]); rec(j + 1, s, elegidos); elegidos.pop();
      if (out.length) return;
    }
  })(0, 0, []);
  return out.length ? out[0].map(z => z.x) : null;
}

// ---------------------------------------------------------------------------
//  Conciliar una cuenta
// ---------------------------------------------------------------------------
function conciliarCuenta(cta, ext, hoja, sem) {
  const { desde, hasta } = sem;
  const movs = ext.movs.map((m, k) => ({ ...m, k, cat: categoria(m) }));
  const filasTodas = hoja ? hoja.filas : [];
  // renglones del archivo candidatos: de unos días antes de la semana hasta el jueves
  // (lo que está antes del "Saldo ok" de la semana anterior ya se concilió: no se vuelve a cruzar)
  const mkAnt = (hoja ? hoja.marcadores : []).filter(x => x.f === sumarDias(desde, -1)).pop();
  const filas = filasTodas.filter(x => x.f >= sumarDias(desde, -7) && x.f <= hasta && (x.f >= desde || (mkAnt && x.r > mkAnt.r))).map(x => ({ ...x, usada: false }));
  const resumenDe = (mes) => (hoja && hoja.resumen[mes]) || [];
  // 1) grupos: solo si la hoja tiene el renglón del mes para ese concepto
  const grupos = {};
  const sueltos = [];
  for (const m of movs) {
    const mes = m.f.slice(0, 7);
    const ren = m.cat ? renglonDe(m.cat, resumenDe(mes)) : null;
    if (m.cat && ren) {
      const k = mes + '|' + ren.det;
      grupos[k] = grupos[k] || { mes, renglon: ren.det, r: ren.r, cats: {}, n: 0, total: 0, deb: 0, cred: 0 };
      const g = grupos[k]; g.n++; g.total = r2(g.total + m.i); g.cats[m.cat] = (g.cats[m.cat] || 0) + 1;
      if (m.i >= 0) g.deb = r2(g.deb + m.i); else g.cred = r2(g.cred - m.i);
    } else sueltos.push(m);
  }
  const pares = [], revisar = [];
  const usar = (f) => { f.usada = true; return f; };
  const par = (m, f, como) => pares.push({ f: m.f, c: m.c, i: m.i, fila: f.r, det: f.det, tipo: f.tipo, ff: f.f, como });
  // cheques propios: pendientes del bloque + renglones con número de cheque
  const bloque = (hoja && hoja.bloque) || [];
  const chequesDebitados = [];
  let pend = sueltos;
  // 2) cheques por número
  if (cta.cheques) {
    const resto = [];
    for (const m of pend) {
      const nro = (sinAc(m.c).match(/ECHEQ.*?NRO[.:]?\s*(\d+)\s*$/) || [])[1] || (/ECHEQ|CHEQUE/.test(sinAc(m.c)) && m.comp && Number(m.comp) ? String(Number(m.comp)) : null);
      if (nro && m.i < 0) {
        const f = filasTodas.find(x => String(Number(x.tipo)) === nro && cent(x.imp) === cent(m.i) && !x._ch) || null;
        const b = bloque.find(x => String(Number(x.nro)) === nro && cent(x.imp) === cent(-m.i) && !x._ch);
        if (f || b) {
          if (f) f._ch = true; if (b) b._ch = true;
          const fv = filas.find(x => x.r === (f && f.r)); if (fv) fv.usada = true;
          pares.push({ f: m.f, c: m.c, i: m.i, fila: f ? f.r : b.r, det: f ? f.det : b.benef, tipo: nro, ff: f ? f.f : b.f, como: 'cheque' });
          chequesDebitados.push(nro); continue;
        }
      }
      resto.push(m);
    }
    pend = resto;
  }
  // 3) importe exacto: primero los de la misma fecha y después la fecha más cercana
  for (const tope of [0, 5]) {
    const resto = [];
    for (const m of pend) {
      // un depósito en efectivo no puede ser un renglón de la semana anterior: ese ya tuvo su propio depósito
      const c = filas.filter(x => !x.usada && cent(x.imp) === cent(m.i) && Math.abs(diasEntre(x.f, m.f)) <= tope && !(m.i > 0 && x.f < desde && RE_DEP.test(x.det)));
      if (c.length) { c.sort((a, b) => Math.abs(diasEntre(a.f, m.f)) - Math.abs(diasEntre(b.f, m.f))); par(m, usar(c[0]), 'importe'); }
      else resto.push(m);
    }
    pend = resto;
  }
  let resto = [];
  // 4) Mercado Pago: el impuesto de 0,6 % viene incluido en el pago
  const extraImp = [];
  if (cta.id === 'mp') {
    resto = [];
    for (const m of pend) {
      const c = filas.find(x => !x.usada && m.i < 0 && x.imp < 0 && Math.abs(cent(x.imp * 1.006) - cent(m.i)) <= 2 && Math.abs(diasEntre(x.f, m.f)) <= 5);
      if (c) { usar(c); pares.push({ f: m.f, c: m.c, i: m.i, fila: c.r, det: c.det, tipo: c.tipo, ff: c.f, como: 'mp06', base: c.imp, imp06: r2(m.i - c.imp) }); extraImp.push({ m, imp: r2(m.i - c.imp) }); }
      else resto.push(m);
    }
    pend = resto;
  }
  // 5) movimientos que se anulan entre sí (rechazo y reingreso)
  resto = [];
  const anulados = new Set();
  for (const m of pend) {
    if (anulados.has(m.k)) continue;
    const o = pend.find(x => x !== m && !anulados.has(x.k) && cent(x.i) === -cent(m.i) && x.f === m.f && /RCHZ|RECHAZ|DEVOL|\bDEV\b|REVERS|REINTEG|ANULA|EXTORN|CONTRA ?ASIENTO/.test(sinAc(x.c + ' ' + m.c)));
    if (o) { anulados.add(m.k); anulados.add(o.k); pares.push({ f: m.f, c: m.c, i: m.i, fila: null, det: 'Se anula con ' + o.c, tipo: '', ff: m.f, como: 'anula' }, { f: o.f, c: o.c, i: o.i, fila: null, det: 'Se anula con ' + m.c, tipo: '', ff: o.f, como: 'anula' }); }
  }
  pend = pend.filter(m => !anulados.has(m.k));
  // 6) varios movimientos del banco = un renglón / un movimiento = varios renglones
  const idItem = (tipo, f, i, n) => `${cta.id}:${tipo}:${f}:${cent(i)}:${n}`;
  let pendFilas = () => filas.filter(x => !x.usada && x.f >= desde && x.f <= hasta);
  for (const f of pendFilas()) {
    // los depósitos en efectivo solo pueden sumar un renglón de depósitos: cada uno es de un local
    const cand = pend.filter(m => Math.sign(m.i) === Math.sign(f.imp) && Math.abs(diasEntre(f.f, m.f)) <= 3 && (!RE_DEP_BANCO.test(sinAc(m.c)) || RE_DEP.test(f.det)));
    const s = buscarSuma(cand.map(m => ({ ...m, imp: m.i })), f.imp);
    if (s) {
      usar(f); const ks = new Set(s.map(x => x.k)); pend = pend.filter(m => !ks.has(m.k));
      revisar.push({ id: idItem('suma', f.f, f.imp, s.length), tipo: 'suma', titulo: `${s.length} movimientos del banco, un renglón`, banco: s.map(x => ({ f: x.f, c: x.c, i: x.i })), archivo: [{ r: f.r, f: f.f, det: f.det, i: f.imp, tipo: f.tipo }], dif: 0 });
    }
  }
  resto = [];
  for (const m of pend) {
    const cand = filas.filter(x => !x.usada && Math.sign(x.imp) === Math.sign(m.i) && Math.abs(diasEntre(x.f, m.f)) <= 3 && (!RE_DEP.test(x.det) || RE_DEP_BANCO.test(sinAc(m.c))));
    const s = buscarSuma(cand, m.i);
    if (s) { s.forEach(usar); revisar.push({ id: idItem('suma2', m.f, m.i, s.length), tipo: 'suma', titulo: `Un movimiento del banco, ${s.length} renglones`, banco: [{ f: m.f, c: m.c, i: m.i }], archivo: s.map(x => ({ r: x.r, f: x.f, det: x.det, i: x.imp, tipo: x.tipo })), dif: 0 }); }
    else resto.push(m);
  }
  pend = resto;
  // 6 bis) mismo pago con centavos de diferencia: el renglón toma el importe del banco
  resto = [];
  for (const m of pend) {
    const x = filas.filter(x => !x.usada && x.f >= sumarDias(desde, -3) && Math.sign(x.imp) === Math.sign(m.i) && Math.abs(x.imp - m.i) < 1 && cent(x.imp) !== cent(m.i) && Math.abs(m.i) > 1000 && Math.abs(diasEntre(x.f, m.f)) <= 3).sort((a, b) => Math.abs(a.imp - m.i) - Math.abs(b.imp - m.i))[0];
    if (x) { usar(x); revisar.push({ id: idItem('cuota', m.f, m.i, 1), tipo: 'cuota', centavos: true, titulo: 'Renglón con centavos de diferencia', banco: [{ f: m.f, c: m.c, i: m.i }], archivo: [{ r: x.r, f: x.f, det: x.det, i: x.imp, tipo: x.tipo }], dif: r2(m.i - x.imp) }); }
    else resto.push(m);
  }
  pend = resto;
  // 6 ter) todas las acreditaciones de haberes del día = un renglón
  for (const f of pendFilas()) {
    const cand = pend.filter(m => /HABERES|REMUNERACION/.test(sinAc(m.c)) && Math.sign(m.i) === Math.sign(f.imp) && m.f === f.f);
    if (cand.length > 1 && cent(cand.reduce((a, m) => a + m.i, 0)) === cent(f.imp)) {
      usar(f); const ks = new Set(cand.map(x => x.k)); pend = pend.filter(m => !ks.has(m.k));
      revisar.push({ id: idItem('suma', f.f, f.imp, cand.length), tipo: 'suma', titulo: `${cand.length} movimientos del banco, un renglón`, banco: cand.map(x => ({ f: x.f, c: x.c, i: x.i })), archivo: [{ r: f.r, f: f.f, det: f.det, i: f.imp, tipo: f.tipo }], dif: 0 });
    }
  }
  // 7) mismo pago con diferencia: comex (comisiones e impuestos) o cuota de préstamo con otro importe
  resto = [];
  for (const m of pend) {
    const cand = filas.filter(x => !x.usada && Math.sign(x.imp) === Math.sign(m.i) && Math.abs(diasEntre(x.f, m.f)) <= 3);
    const esComex = /CEXT|OPERACIONES DIVERSAS|COMERCIO EXT|GP-TRANSF/.test(sinAc(m.c));
    let elegido = null, tipo = null;
    for (const x of cand) {
      const d = Math.abs(m.i - x.imp), base = Math.abs(m.i);
      const comexFila = /\bCOMEX|EXTERIOR|CARTA DE CR|FIMPO|FINANCIAMIENTO/i.test(sinAc(x.det));
      if ((esComex || comexFila) && Math.abs(m.i) >= Math.abs(x.imp) && d <= base * 0.25) { elegido = x; tipo = 'comex'; break; }
      if (!esComex && !/AFIP|PROVEED|TRF |HABERES|SERV/.test(sinAc(m.c)) && /PRESTAMO|LEASING|CUOTA/i.test(sinAc(x.det)) && d <= base * 0.3) { elegido = x; tipo = 'cuota'; break; }
    }
    if (!elegido && esComex) {
      const c2 = cand.filter(x => Math.abs(m.i) >= Math.abs(x.imp) && Math.abs(m.i - x.imp) <= Math.abs(m.i) * 0.05).sort((a, b) => Math.abs(m.i - a.imp) - Math.abs(m.i - b.imp));
      if (c2.length) { elegido = c2[0]; tipo = 'comex'; }
    }
    if (elegido) {
      usar(elegido);
      revisar.push({ id: idItem(tipo, m.f, m.i, 1), tipo, titulo: tipo === 'cuota' ? 'Cuota con importe distinto' : 'Pago al exterior con diferencia', banco: [{ f: m.f, c: m.c, i: m.i }], archivo: [{ r: elegido.r, f: elegido.f, det: elegido.det, i: elegido.imp, tipo: elegido.tipo }], dif: r2(m.i - elegido.imp) });
    } else resto.push(m);
  }
  pend = resto;
  // 8) lo que queda: movimientos sin renglón y renglones sin movimiento
  for (const m of pend) revisar.push({ id: idItem('sinren', m.f, m.i, m.k), tipo: 'sin_renglon', titulo: 'Movimiento del banco sin renglón', banco: [{ f: m.f, c: m.c, i: m.i, d: m.d }], archivo: [], dif: m.i });
  // lo que está después del último día del extracto todavía no se puede controlar
  for (const f of pendFilas()) {
    if (f.tipo && /^\d+$/.test(f.tipo) && cta.cheques) continue;
    if (ext.ultima && f.f > ext.ultima) continue; // cheque propio todavía no debitado: va a la lista de cheques
    revisar.push({ id: idItem('sinbanco', f.f, f.imp, f.r), tipo: 'sin_banco', titulo: 'Renglón del archivo sin movimiento en el banco', banco: [], archivo: [{ r: f.r, f: f.f, det: f.det, i: f.imp, tipo: f.tipo }], dif: -f.imp });
  }
  // impuesto de Mercado Pago separado: se suma al renglón del impuesto
  if (extraImp.length) {
    const mes = hasta.slice(0, 7); const ren = renglonDe('IMP', resumenDe(mes));
    if (ren) { const k = mes + '|' + ren.det; grupos[k] = grupos[k] || { mes, renglon: ren.det, r: ren.r, cats: {}, n: 0, total: 0, deb: 0, cred: 0 }; for (const e of extraImp) { grupos[k].n++; grupos[k].total = r2(grupos[k].total + e.imp); grupos[k].cred = r2(grupos[k].cred - e.imp); } }
  }
  // controles de saldo
  const marc = (hoja ? hoja.marcadores : []).filter(x => x.f).sort((a, b) => a.f.localeCompare(b.f));
  const mkHasta = marc.filter(x => x.f === hasta).pop();
  const mkPrev = marc.filter(x => x.f < desde).pop();
  const semanaFilas = filasTodas.filter(x => x.f >= desde && x.f <= hasta);
  const control = { saldoIni: ext.saldoIni, saldoFin: ext.saldoFin, modo: mkHasta ? 'cerrado' : 'abierto', marcador: (mkHasta || mkPrev || null), marcadorEsperado: sumarDias(desde, -1),
    filasSemana: r2(semanaFilas.reduce((a, x) => a + x.imp, 0)), nFilasSemana: semanaFilas.length,
    // lo que el saldo corrido suma después del "Saldo ok" anterior (aunque algún renglón esté antes o después de su fecha)
    filasDesdeMarca: mkPrev ? r2(filasTodas.filter(x => x.r > mkPrev.r && x.f <= hasta).reduce((a, x) => a + x.imp, 0)) : null, grupos: r2(Object.values(grupos).reduce((a, g) => a + g.total, 0)),
    ultMov: ext.ultima || null, saldoBancoBloque: hoja && hoja.saldoBancoBloque !== null && hoja.saldoBancoBloque !== undefined ? r2(hoja.saldoBancoBloque) : null,
    baseBloque: hoja && hoja.saldoBancoBloque ? r2(hoja.saldoBancoBloque - bloque.reduce((a, b) => a + b.imp, 0)) : null };
  // cheques pendientes (solo la cuenta con cheques)
  let chequesPend = [];
  if (cta.cheques) {
    const base = bloque.filter(b => !b._ch).map(b => ({ f: b.f, nro: b.nro, benef: b.benef, imp: b.imp, vencido: b.vencido, origen: 'bloque' }));
    const ya = new Set(base.map(b => String(Number(b.nro))));
    for (const x of filasTodas) if (/^\d+$/.test(x.tipo) && x.f <= hasta && !x._ch && x.imp < 0 && !ya.has(String(Number(x.tipo))) && (mkHasta ? false : x.f >= desde)) { base.push({ f: x.f, nro: x.tipo, benef: x.det, imp: r2(-x.imp), vencido: false, origen: 'semana' }); ya.add(String(Number(x.tipo))); }
    chequesPend = base;
  }
  control.chequesPend = r2(chequesPend.reduce((a, c) => a + c.imp, 0));
  return {
    id: cta.id, nombre: cta.nombre, hoja: cta.hoja, moneda: cta.moneda, banco: cta.banco,
    movs: movs.length, agrupados: movs.length - sueltos.length + 0, sueltos: sueltos.length,
    grupos: Object.values(grupos).map(g => ({ ...g, cats: Object.keys(g.cats).map(k => NOMBRE_CAT[k] || k) })), pares, revisar, control, chequesPend, chequesDebitados,
  };
}

// ---------------------------------------------------------------------------
//  Semana completa
// ---------------------------------------------------------------------------
function semanaPorDefecto(hoy) {
  // del viernes anterior al jueves anterior a hoy
  const d = new Date((hoy || new Date().toISOString().slice(0, 10)) + 'T12:00:00Z');
  const dow = d.getUTCDay(); // 0 dom … 4 jue
  const atras = ((dow - 4 + 7) % 7) || 7;
  const hasta = sumarDias(d.toISOString().slice(0, 10), -atras);
  return { desde: sumarDias(hasta, -6), hasta };
}
function leerTabla(wb, buscarCab) {
  const f = filasDe(wb.Sheets[wb.SheetNames[0]]);
  const h = f.findIndex(r => r && r.some(x => buscarCab.test(String(x || ''))));
  if (h < 0) return { cab: [], filas: [] };
  const cab = f[h].map(x => String(x ?? '').trim());
  return { cab, filas: f.slice(h + 1).filter(r => r && r.some(x => x !== null && x !== '')) };
}
function leerRecibos(a) {
  const { cab, filas } = leerTabla(a.wb, /Nro\. Rec\./);
  const k = (n) => cab.findIndex(x => sinAc(x) === sinAc(n));
  return filas.map(r => ({ nro: String(r[k('Nro. Rec.')] ?? ''), f: fecha(r[k('Fecha')]), cliente: String(r[k('Cliente')] ?? '').replace(/^\d+\s*-\s*/, ''), dep: num(r[k('Dep. bancar.')]), mp: num(r[k('MercadoPago')]), total: num(r[k('Total')]) })).filter(x => x.nro);
}
function leerPagos(a) {
  const { cab, filas } = leerTabla(a.wb, /Nro\. Orden/);
  const k = (n) => cab.findIndex(x => sinAc(x) === sinAc(n));
  return filas.map(r => ({ nro: String(r[k('Nro. Orden')] ?? ''), f: fecha(r[k('Fecha')]), prov: String(r[k('Proveedor')] ?? '').replace(/^\d+\s*-\s*/, ''), transf: num(r[k('Transferencias')]), propios: num(r[k('Ch. Propios')]), total: num(r[k('Total')]) })).filter(x => /^\d+$/.test(x.nro));
}
function leerCartera(a) {
  const { cab, filas } = leerTabla(a.wb, /Nro\. de Cheque/);
  const k = (re) => cab.findIndex(x => re.test(x));
  const cN = k(/Nro\. de Cheque/), cB = k(/^Banco$/), cI = k(/^Importe$/), cV = k(/Vencim/);
  return filas.map(r => ({ nro: String(r[cN] ?? '').trim(), banco: String(r[cB] ?? '').trim(), cliente: String(r[cB + 1] ?? '').trim(), imp: r2(num(r[cI])), venc: fecha(r[cV]) })).filter(x => x.imp && x.venc);
}
function leerEmitidos(a) {
  const f = filasDe(a.wb.Sheets[a.wb.SheetNames[0]]);
  const h = f.findIndex(r => r && r.some(x => /N[ºo°] de cheque/.test(String(x || ''))));
  const cab = (f[h] || []).map(x => String(x ?? '').trim());
  const k = (re) => cab.findIndex(x => re.test(x));
  const cN = k(/N[ºo°] de cheque/), cA = k(/Emitido a/), cP = k(/Fecha de pago/), cI = k(/^Importe$/), cE = k(/^Estado$/);
  return f.slice(h + 1).filter(r => r && r[cN]).map(r => ({ nro: String(Number(r[cN])), benef: String(r[cA] ?? '').trim(), f: fecha(r[cP]), imp: r2(num(r[cI])), estado: String(r[cE] ?? '') }));
}

// ---------------------------------------------------------------------------
//  Renglón propuesto: qué se escribiría en el archivo para un movimiento que no tiene renglón
//  seguro = se dedujo de un dato (recibo, orden de pago, la otra cuenta, el historial). Si no, es el nombre que trae el banco.
// ---------------------------------------------------------------------------
const CUIT_PROPIO = '30711625433';
const PROPIA = { galicia: 'Banco Galicia', bbva: 'Banco Francés', macro: 'Banco Macro', nacion: 'Banco Nación', bapro: 'Banco Provincia', mp: 'Mercado Pago', santander: 'Banco Santander' };
const GENERICAS = new Set(['SOCIEDAD', 'ANONIMA', 'SRL', 'SAS', 'ARGENTINA', 'TRANSF', 'DATANET', 'FACTUR', 'FACTURAS', 'VARIOS', 'CIRC', 'CERRADO', 'CREDIN', 'TRANSFERENCIA', 'CREDITO', 'DEBITO', 'BANCO', 'PAGO', 'SERVICIOS', 'GASTRONOMIA', 'GELATO', 'GELATERIA', 'HELADOS', 'GROUP', 'CENTRO', 'GRUPO', 'ASOCIACION', 'CONSORCIO', 'CIVIL']);
const palNom = (t) => sinAc(t).replace(/[^A-Z0-9&# ]/g, ' ').split(' ').filter(w => w.length >= 3 && !/^\d+$/.test(w) && !GENERICAS.has(w));
// los bancos cortan los nombres: "PLUMERILL" es "PLUMERILLOS"
const igualPal = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
function parecido(a, b) { const x = palNom(a), y = palNom(b); if (!x.length || !y.length) return 0; const n = x.filter(w => y.some(z => igualPal(w, z))).length; return n / x.length; }
const cuitDe = (t) => { const m = String(t).match(/(?:^|\D)((?:20|23|24|27|30|33|34)\d{9})(?!\d)/); return m ? m[1] : ''; };
const nroRecCliente = (t) => String(t || '').split(/\s+-\s+|\s+\(/)[0].trim();
// nombre de la otra parte, sin los agregados del banco
function nombreBanco(m) {
  const c = String(m.c || ''), d = String(m.d || '');
  if (/^(COMERCIO EXT|UG-|GP-|OG-|DNET|PAGOS? AFIP|AFIP|BANCO BICE|PAGO PRESTAMO|PAGO TOTAL|TRASP|CR INTERDEP|DB PAGO|DB PM|EMIS TRANSF|DEBITO DEBIN|DEB LOTE|DEV\.? PCT|IVA TASA|CREDITO DESCUENTO)|NUMERO DE OPERACION/.test(sinAc(c))) return '';
  if (/·/.test(d)) { const p = d.split('·').map(x => x.trim()); const n = p[1] || ''; if (n && !/^ACRED\.|^\d+$/.test(n)) return n; }
  let n = c.replace(/^(TEF DATANET PR|TRANSF\.? FACTUR|TRANSFERENCIA (ENVIADA|RECIBIDA)|PAGO CON QR|ING TRANSF:|CCERR|TRANSF\b(?!:)|TRPRO|CREDIN:|TRANSF:|CR\.TRAN\.|DEP\.INTER\.|CREDITO TRANSFERENCIA DE)\s*/i, '').replace(/\b(20|23|24|27|30|33|34)\d{9}\b.*$/, (x, a, i, t) => (t.slice(0, i).trim() ? '' : x.replace(/^\d{11}\s*/, '')));
  n = n.replace(/\s(RE\.|ID\.|N:|C:).*$/, '').replace(/[-:\s]+$/, '').trim();
  return /^[A-Z0-9]{18,}$/.test(n) || !/[A-Z]{3}/i.test(n) ? '' : n;
}
function contextoPropuestas({ hojas, extractos, recibos, pagos, cartera, usadosR, usadosOP, cuentas, desde, aprendido }) {
  const px = { extractos, hojas, recibos: recibos.filter(r => !usadosR.has(r.nro)), pagos: pagos.filter(p => !usadosOP.has(p.nro)), cartera, usados: new Set(), aprendido: { ...(aprendido || {}) }, hist: [], porCuit: {} };
  // historial: los nombres ya escritos en el archivo, con cuántas veces se usaron
  const h = new Map();
  for (const [id, x] of Object.entries(hojas)) for (const f of x.filas) {
    if (!f.det || /^\d+$/.test(f.tipo) || f.f < sumarDias(desde, -400) || RE_DEP.test(f.det) || /CUOTA|PRESTAMO|COMEX|FRANCHRIS|CHEQ|LIQ|ADUANER|REINTEGRO|DEPOSITO|SINDICATO|PARTICULAR/.test(sinAc(f.det))) continue;
    const k = Math.sign(f.imp) + '|' + sinAc(f.det); const o = h.get(k) || { det: f.det, tipo: f.tipo, signo: Math.sign(f.imp), n: 0, f: '' }; o.n++; if (f.f >= o.f) { o.f = f.f; o.det = f.det; o.tipo = f.tipo; } h.set(k, o);
  }
  px.hist = [...h.values()];
  // cheques de clientes conocidos: los de cartera y los que ya se acreditaron ("Acreditacion cheque Nº3894-MICAKI SRL")
  px.cheques = cartera.map(c => ({ n: Number(c.nro), cliente: nroRecCliente(c.cliente) }));
  for (const x of Object.values(hojas)) for (const f of x.filas) { const q = f.imp > 0 && /CHEQ/.test(sinAc(f.det)) && String(f.det).match(/N[º°o]?\.?\s*0*(\d+)\s*-\s*(.{3,})$/i); if (q) px.cheques.push({ n: Number(q[1]), cliente: q[2].trim(), hist: true }); }
  // descripciones ya usadas, para sugerir al escribir
  const ds = new Map();
  for (const x of Object.values(hojas)) for (const f of x.filas) { if (!f.det || /^\d+$/.test(f.tipo) || f.f < sumarDias(desde, -200) || RE_DEP.test(f.det) || /CHEQ/.test(sinAc(f.det))) continue; const k = sinAc(f.det), o = ds.get(k) || [f.det, f.tipo, 0, '']; o[2]++; if (f.f > o[3]) o[3] = f.f; ds.set(k, o); }
  px.descripciones = [...new Set([...[...ds.values()].sort((a, b) => b[2] - a[2]).slice(0, 700), ...[...ds.values()].sort((a, b) => b[3].localeCompare(a[3])).slice(0, 500)])].map(x => x.slice(0, 3));
  // CUIT ya conocidos: los movimientos de esta semana que sí tienen renglón
  for (const c of cuentas) for (const p of (c.pares || [])) {
    if (!p.det || p.como === 'anula' || p.como === 'cheque') continue;
    const m = (extractos[c.id]?.movs || []).find(x => x.f === p.f && x.c === p.c && cent(x.i) === cent(p.i)); if (m) aprender(px, m, p.det, p.tipo);
  }
  return px;
}
// Cómo se reconoce a la otra parte: el número de cliente del servicio (cada medidor o partida es de un local) o el CUIT
function claveDe(m) {
  const sg = m.i > 0 ? '+' : '-', p = String(m.d || '').split('·').map(x => x.trim());
  if (/PAGO DE SERV|DEB\. ?AUTOM/.test(sinAc(m.c)) && p.length >= 3 && /^\d{7,}$/.test(p[2])) return 'n' + p[2] + sg;
  const q = cuitDe(m.c + ' ' + (m.d || '')); return q && q !== CUIT_PROPIO ? q + sg : '';
}
function aprender(px, m, det, tipo) {
  const k = claveDe(m); if (!k || !det || /VER LOCAL|^TRANSFERENCIA RECIBIDA/.test(sinAc(det))) return;
  const a = px.aprendido[k];
  if (!a) { px.aprendido[k] = { det, tipo: tipo || '' }; return; }
  if (sinAc(a.det) === sinAc(det) || (parecido(a.det, det) > 0.6 && parecido(det, a.det) > 0.6 && !/SIND|MUTUAL|ABL|EDEA|CTA PART/.test(sinAc(det))) || (a.ops || []).some(o => sinAc(o) === sinAc(det))) return;
  // el mismo CUIT con más de un concepto (por ejemplo, un sindicato): se ofrecen las opciones
  px.aprendido[k] = { ...a, varios: true, ops: [...(a.ops || [a.det]), det].slice(-8) };
}
// ¿Alcanza con el nombre del banco? No, si es un impuesto o servicio (falta el local), un sindicato, una transferencia a una
// persona, un cheque sin cliente o un movimiento sin nombre: eso se clasifica a mano la primera vez.
function faltaClasificar(m, p) {
  if (p.seguro) return false;
  const C = sinAc(m.c), T = C + ' ' + sinAc(m.d || '');
  return !p.det || /VER LOCAL|^ACREDITACION CHEQUE/.test(sinAc(p.det)) || /PAGO DE SERV|P\.SERV|TERCEROS|DEBIN|B TO B|TRANSFERENCIA ENVIADA|PAGO CON QR|DB\.TRAN|NUMERO DE OPER|INTERDEP/.test(C) && m.i < 0 || /\bSIND|MUTUAL|CONSORCIO|ASOC\b|ASOCIACION/.test(T) || /FRANCHRIS$/.test(sinAc(p.det)) || (m.i > 0 && (/\//.test(p.det) || (/^TRANSF /.test(C) && p.det.length <= 10))) || !!p.varios || !/[A-Z]{3}/.test(sinAc(p.det));
}
function proponer(id, m, px) {
  const T = sinAc(m.c + ' ' + (m.d || '')), C = sinAc(m.c), q = cuitDe(m.c + ' ' + (m.d || '')), P = (det, tipo, por, seguro = true) => ({ det, tipo: tipo || '', por, seguro });
  const mk = id + '|' + m.f + '|' + cent(m.i) + '|' + T;
  // fondos y transferencias entre cuentas propias
  if (/SUSCRIPCION FIMA/.test(T)) return P('Suscripción FIMA', '', 'Concepto del banco');
  if (/RESCATE FIMA/.test(T)) return P('Rescate FIMA', '', 'Concepto del banco');
  if (/LIQ\.?SUSC/.test(T)) return P('Suscripción Pionero', '', 'Concepto del banco');
  if (/SOL\.?RESC/.test(T)) return P('Rescate Pionero', '', 'Concepto del banco');
  if (/0589350/.test(T)) return P('Crédito transferencia Cuenta DNI', '', 'Cuenta propia');
  if (id === 'bapro_dni' && /0053665/.test(T)) return P('Banco Provincia Franchris', '-', 'Cuenta propia');
  if (/DELIVERY HERO/.test(T)) return /DELIVERY HERO FI/.test(T) ? P('PagosYa', '', 'Concepto del banco') : P('DELIVERY HERO E-COMMERCE S.A.- PEYA MARKET FLOW', 'R', 'Concepto del banco');
  if (/DEB LOTE/.test(C)) return P(detHaberes(m.f), '', 'Haberes, según la fecha', false);
  if (q === CUIT_PROPIO || /FRANCHRIS2010|MACRONLINE|CUENTA PROPIA|MISMO TIT|MIS TIT|DNET CREDITO/.test(T)) {
    if (/EFECTIVO|DEP\.INTER|POR CAJA|EFVO/.test(C)) return P('Deposito en efectivo - Ver Local', '', 'Depósito en efectivo', false);
    const otras = [0, 1].map(t => Object.entries(px.extractos).filter(([o, e]) => o !== id && PROPIA[o] && e.movs.some(x => cent(x.i) === -cent(m.i) && Math.abs(diasEntre(x.f, m.f)) <= t))).find(l => l.length) || Object.entries(px.hojas).filter(([o, h]) => o !== id && PROPIA[o] && h.filas.some(x => cent(x.imp) === -cent(m.i) && Math.abs(diasEntre(x.f, m.f)) <= 1 && /FRANCHRIS/.test(sinAc(x.det)))), otra = otras[0];
    const cbu = (T.match(/\b(285|007|017|011|014|072)-/) || [])[1], porCbu = { 285: 'macro', '007': 'galicia', '017': 'bbva', '011': 'nacion', '014': 'bapro', '072': 'santander' }[cbu];
    const o = porCbu || (otra && otra[0]);
    return P(`${o ? PROPIA[o] : 'Banco'} Franchris`, m.i < 0 ? '-' : '', o ? 'Está en la otra cuenta' : 'Transferencia entre cuentas propias', !!porCbu || otras.length === 1);
  }
  // depósitos en efectivo: el local lo pone la caja fuerte
  if (RE_DEP_BANCO.test(C)) return P('Deposito en efectivo - Ver Local', '', 'Depósito en efectivo', false);
  // e-cheq de terceros acreditado: por número en cartera
  const ch = C.match(/ECHEQ.*?\bQ ?(\d+)/);
  if (ch && m.i > 0) {
    const n = String(Number(ch[1])), c = px.cartera.find(x => String(Number(x.nro)) === n && Math.abs(x.imp - m.i) < 1);
    // las chequeras son correlativas: el cliente es el del número más cercano
    const cerca = Number(n) >= 100 ? px.cheques.filter(x => Math.abs(x.n - Number(n)) <= (Number(n) >= 1000 ? 40 : 8)).sort((a, b) => Math.abs(a.n - Number(n)) - Math.abs(b.n - Number(n)) || (b.hist ? 1 : 0) - (a.hist ? 1 : 0)) : [];
    if (!c && cerca.length) { const uno = Math.abs(cerca[0].n - Number(n)) <= 5 && cerca.every(x => parecido(cerca[0].cliente, x.cliente) > 0.5 || parecido(x.cliente, cerca[0].cliente) > 0.5); return { ...P(`Acreditacion cheque Nº${n}-${cerca[0].cliente}`, '', uno ? `Misma chequera que el Nº${cerca[0].n}` : `Número cercano al ${cerca[0].n}`, uno), ...(uno ? {} : { varios: true, ops: [...new Set(cerca.map(x => `Acreditacion cheque Nº${n}-${x.cliente}`))].slice(0, 6) }) }; }
    return c ? P(`Acreditacion cheque Nº${n}-${nroRecCliente(c.cliente)}`, '', 'Cheque en cartera') : P(`Acreditacion cheque Nº${n}`, '', 'Falta el cliente: no está en cheques en cartera', false);
  }
  const nom = nombreBanco(m), ap = px.aprendido[claveDe(m)] || null;
  if (ap && !ap.varios && claveDe(m)[0] === 'n') return P(ap.det, ap.tipo, 'Mismo número de cliente');
  const elegir = () => ({ ...P(nom || ap.det, ap.tipo, 'Puede ser: ' + ap.ops.join(' · '), false), varios: true, ops: ap.ops });
  const hist = (min) => { const c = px.hist.filter(x => x.signo === Math.sign(m.i)).map(x => ({ x, s: parecido(nom, x.det) })).filter(o => o.s >= min).sort((a, b) => b.s - a.s || b.x.n - a.x.n); return c.length ? c[0].x : null; };
  if (m.i > 0) {
    // cobranza: recibo con el mismo importe
    const rs = px.recibos.filter(r => !px.usados.has('r' + r.nro) && [r.dep, r.mp, r.total].some(v => v && Math.abs(v - m.i) < 0.02) && Math.abs(diasEntre(r.f, m.f)) <= 7);
    const conNombre = rs.filter(r => parecido(nom, r.cliente) > 0.5 || (ap && parecido(ap.det, r.cliente) > 0.5));
    const r = conNombre[0] || (rs.length === 1 && !nom ? rs[0] : null);
    if (r) { px.usados.add('r' + r.nro); const det = ap && !ap.varios ? ap.det : (hist(0.99)?.det || nroRecCliente(r.cliente)); aprender(px, m, det, 'R'); return { ...P(det, 'R', `Recibo ${r.nro}`), clave: mk }; }
    if (ap) return ap.varios ? elegir() : P(ap.det, ap.tipo, 'Mismo CUIT que otro cobro');
    const h = nom && hist(0.99);
    if (h) { if (h.tipo === 'R') aprender(px, m, h.det, 'R'); return P(h.det, h.tipo, 'Ya figura en el archivo'); }
    if (rs.length === 1) return P(nom || nroRecCliente(rs[0].cliente), 'R', nom ? `Recibo ${rs[0].nro}: mismo importe, otro nombre` : `Recibo ${rs[0].nro}: mismo importe`, false);
    return P(nom, nom ? 'R' : '', nom ? 'Nombre que trae el banco' : 'El banco no trae el nombre', false);
  }
  if (/HABERES|REMUNERACION/.test(C)) return P(detHaberes(m.f), '', 'Haberes, según la fecha', false);
  // servicios con débito automático
  if (/DEB\. ?AUTOM|CAMUZZI|OSDE/.test(T)) { const base = nom || C.split(' ')[0]; const h = px.hist.filter(x => x.signo < 0 && igualPal(palNom(x.det)[0] || '', palNom(base)[0] || '-')).sort((a, b) => b.n - a.n)[0]; return h ? P(h.det, h.tipo, 'Ya figura en el archivo') : P(base, '', 'Nombre que trae el banco', false); }
  // proveedores: orden de pago con el mismo importe
  const ops = px.pagos.filter(p => !px.usados.has('p' + p.nro) && [p.transf, p.total].some(v => v && Math.abs(v + m.i) < 0.02) && Math.abs(diasEntre(p.f, m.f)) <= 10);
  const op = ops.find(p => parecido(nom, p.prov) > 0.5);
  if (op) { px.usados.add('p' + op.nro); return { ...P(nom || op.prov, 'OP', `Orden de pago ${op.nro}`), clave: mk }; }
  if (ap) return ap.varios ? elegir() : P(ap.det, ap.tipo, 'Mismo CUIT que otro pago');
  if (ops.length === 1) return P(nom || ops[0].prov, 'OP', `Orden de pago ${ops[0].nro}: mismo importe, otro nombre`, false);
  return P(nom, nom && /PROVEED/.test(C) ? 'OP' : '', nom ? 'Nombre que trae el banco' : 'El banco no trae el nombre', false);
}

// Qué son los haberes según la fecha: aguinaldo (junio y diciembre), sueldo del mes anterior o anticipo
const ES_HABERES = (c) => /HABERES|REMUNERACION|DEB LOTE/.test(sinAc(c));
const MES3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function detHaberes(f) {
  const [a, m, d] = String(f).split('-').map(Number);
  if (m === 12 && d >= 15 && d <= 24) return `SAC 2º ${a}`;
  if (m === 6 && d >= 15) return `SAC 1º ${a}`;
  const mes = (y, x) => `${String(x).padStart(2, '0')}-${y}`;
  if (d <= 10) return `Sueldos ${m === 1 ? mes(a - 1, 12) : mes(a, m - 1)}`;
  if (d >= 28) return `Sueldos ${mes(a, m)}`;
  return d >= 19 ? `Anticipos sueldos ${MES3[m - 1]}-${a}` : `Sueldos ${MES3[m - 1]}-${a}`;
}
// Los haberes de un día que no tienen renglón van juntos, en un solo renglón
function juntarHaberes(id, l) {
  const g = new Map(), out = [];
  for (const it of l) { const b = it.banco[0]; if (it.tipo === 'sin_renglon' && b.i < 0 && ES_HABERES(b.c) && !it.varios) { if (!g.has(b.f)) g.set(b.f, []); g.get(b.f).push(it); } else out.push(it); }
  for (const [f, xs] of g) {
    if (xs.length === 1) { out.push(xs[0]); continue; }
    const t = r2(xs.reduce((a, it) => a + it.banco[0].i, 0));
    out.push({ id: [id, 'haberes', f, Math.abs(cent(t)), xs.length].join(':'), tipo: 'sin_renglon', varios: xs.length, titulo: 'Haberes sin renglón en el archivo', banco: [{ f, c: `${xs[0].banco[0].c} (${xs.length} acreditaciones)`, i: t }], archivo: [], dif: t });
  }
  return out;
}
// Repaso de una semana ya guardada con las reglas de hoy, sin volver a subir los archivos: se desarman los cruces dudosos
// y se vuelve a cruzar lo que había quedado de los dos lados.
function repasar(id, revisar, { desde, fin, fijo = () => false }) {
  const ES_PREST = /PREST|PMO|UG-DEBITO|CUOTA|LEASING|BICE/, quedan = []; let pend = [], filas = [], nro = 0, fuera = 0;
  const sinRen = (b) => ({ id: [id, 'sinren', b.f, Math.abs(cent(b.i)), 'r' + nro++].join(':'), tipo: 'sin_renglon', titulo: 'Movimiento del banco sin renglón', banco: [b], archivo: [], dif: b.i });
  const abrir = (it) => { for (const b of it.banco) pend.push(sinRen(b)); for (const a of it.archivo) if (a.f >= desde) filas.push(a); };
  for (const it of revisar) {
    const b = it.banco[0], a = it.archivo[0];
    if (fijo(it.id)) quedan.push(it); // ya lo resolvió una persona
    else if (it.tipo === 'sin_renglon') pend.push(it);
    else if (it.tipo === 'sin_banco') filas.push(a);
    else if (it.tipo === 'suma' && it.banco.some(x => RE_DEP_BANCO.test(sinAc(x.c))) && it.archivo.some(x => !RE_DEP.test(x.det))) abrir(it);
    else if (it.tipo === 'comex' && (/INTERES/.test(sinAc(b.c)) || !/\bCOMEX|EXTERIOR|CARTA DE CR|FIMPO|FINANCIAMIENTO/i.test(sinAc(a.det)))) abrir(it);
    else if (it.tipo === 'cuota' && !it.centavos && !(ES_PREST.test(sinAc(b.c)) && ES_PREST.test(sinAc(a.det)))) abrir(it);
    else if (it.tipo === 'cheque' && b.f > fin) continue;
    else if (it.tipo === 'cuota' && !it.centavos && Math.abs(it.dif) < 1) quedan.push({ ...it, centavos: true, titulo: 'Renglón con centavos de diferencia' });
    else quedan.push(it);
  }
  // renglones posteriores al último día del extracto: todavía no se pueden controlar
  filas = filas.filter(a => { if (a.f <= fin) return true; fuera += a.i; return false; });
  const usada = new Set(), libres = (m, dias, f) => filas.filter(a => !usada.has(a) && Math.sign(a.i) === Math.sign(m.i) && Math.abs(diasEntre(a.f, m.f)) <= dias && f(a)).sort((x, y) => Math.abs(x.i - m.i) - Math.abs(y.i - m.i) || Math.abs(diasEntre(x.f, m.f)) - Math.abs(diasEntre(y.f, m.f)));
  const cruzar = (f) => { pend = pend.filter(it => !f(it, it.banco[0])); };
  cruzar((it, m) => { const a = libres(m, 5, x => cent(x.i) === cent(m.i))[0]; if (a) usada.add(a); return !!a; });
  const cuota = (m, a, cts) => { usada.add(a); quedan.push({ id: [id, 'cuota', m.f, Math.abs(cent(m.i)), 1].join(':'), tipo: 'cuota', ...(cts ? { centavos: true } : {}), titulo: cts ? 'Renglón con centavos de diferencia' : 'Cuota con otro importe', banco: [m], archivo: [a], dif: r2(m.i - a.i) }); return true; };
  cruzar((it, m) => { const a = Math.abs(m.i) > 1000 && libres(m, 3, x => Math.abs(x.i - m.i) < 1)[0]; return a ? cuota(m, a, true) : false; });
  for (const a of filas) { // los haberes del día suman un renglón (sueldos o SAC)
    if (usada.has(a)) continue; const c = pend.filter(it => ES_HABERES(it.banco[0].c) && it.banco[0].f === a.f);
    if (c.length > 1 && cent(c.reduce((t, it) => t + it.banco[0].i, 0)) === cent(a.i)) { usada.add(a); pend = pend.filter(it => !c.includes(it)); quedan.push({ id: [id, 'suma', a.f, Math.abs(cent(a.i)), c.length].join(':'), tipo: 'suma', titulo: `${c.length} movimientos del banco, un renglón`, banco: c.map(it => it.banco[0]), archivo: [a], dif: 0 }); }
  }
  cruzar((it, m) => { if (!ES_PREST.test(sinAc(m.c))) return false; const a = libres(m, 5, x => /PRESTAMO|LEASING|CUOTA/.test(sinAc(x.det)) && Math.abs(x.i - m.i) <= Math.abs(x.i) * 0.3)[0]; return a ? cuota(m, a) : false; });
  for (const a of filas) if (!usada.has(a)) quedan.push({ id: [id, 'sinbanco', a.f, Math.abs(cent(a.i)), a.r].join(':'), tipo: 'sin_banco', titulo: 'Renglón del archivo sin movimiento en el banco', banco: [], archivo: [a], dif: -a.i });
  return { revisar: juntarHaberes(id, [...quedan, ...pend]), fuera: r2(fuera) };
}

function conciliarSemana(archivos, sem) {
  const { desde, hasta } = sem;
  const avisos = [];
  const arch = archivos.find(a => a.tipo === 'archivo');
  const hojas = {};
  if (arch) for (const c of CUENTAS) { const h = leerHoja(arch.wb, c.hoja); if (h) hojas[c.id] = h; }
  else avisos.push('Falta el archivo de tesorería: sin él no se pueden buscar los renglones.');
  const cuentas = [], extractos = {};
  for (const c of CUENTAS) {
    const a = archivos.find(x => x.tipo === 'banco' && x.cuenta === c.id);
    if (!a) { const h = hojas[c.id]; cuentas.push({ id: c.id, nombre: c.nombre, hoja: c.hoja, moneda: c.moneda, banco: c.banco, sinExtracto: true, filasSemana: h ? h.filas.filter(x => x.f >= desde && x.f <= hasta).length : 0, movs: 0, grupos: [], pares: [], revisar: [], control: {}, chequesPend: [] }); continue; }
    let ext;
    // cada cuenta corta donde llega su extracto y arranca al día siguiente de su último "Saldo ok"
    const semC = { ...sem, desde, hasta };
    try {
      ext = leerExtracto(a, desde, hasta);
      const h = hojas[c.id], ult = ext.ultima;
      if (ult && ult >= desde && ult < hasta && (h && h.filas.some(x => x.f > ult && x.f <= hasta) || new Set(ext.movs.map(m => m.f)).size >= 3)) semC.hasta = ult;
      const mk = (h ? h.marcadores : []).filter(x => x.f && x.f < desde).sort((x, y) => x.f.localeCompare(y.f)).pop();
      if (mk && mk.f < sumarDias(desde, -1) && mk.f >= sumarDias(desde, -7) && ext.primera && ext.primera <= sumarDias(mk.f, 1)) {
        const antes = leerExtracto(a, sumarDias(mk.f, 1), sumarDias(desde, -1));
        if (antes.movs.length) semC.desde = sumarDias(mk.f, 1);
      }
      if (semC.hasta !== hasta || semC.desde !== desde) ext = leerExtracto(a, semC.desde, semC.hasta);
    } catch (e) { avisos.push(`${c.nombre}: no se pudo leer ${a.nombre} (${e.message})`); continue; }
    extractos[c.id] = ext;
    const r = conciliarCuenta(c, ext, hojas[c.id], semC);
    r.revisar = juntarHaberes(c.id, r.revisar);
    if (semC.hasta !== hasta) r.hasta = semC.hasta;
    if (semC.desde !== desde) r.desde = semC.desde;
    r.archivo = a.nombre; r.rango = [ext.primera, ext.ultima];
    if (ext.ultima && ext.ultima < hasta && ext.total) avisos.push(`${c.nombre}: el extracto llega hasta el ${ext.ultima.split('-').reverse().join('/')}${r.hasta ? ' y se concilia hasta ese día' : ''}.`);
    if (r.desde) avisos.push(`${c.nombre}: se concilia desde el ${r.desde.split('-').reverse().join('/')}, el día siguiente de su último “Saldo ok”.`);
    cuentas.push(r);
  }
  // cheques emitidos que figuran en el listado del banco y no en el archivo: los que vencen más adelante se agregan solos
  const chequesNuevos = [];
  const corte = (id) => { const x = cuentas.find(z => z.id === id); return [(x && x.desde) || desde, (x && x.hasta) || hasta]; };
  const emit = archivos.filter(a => a.tipo === 'emitidos').flatMap(leerEmitidos);
  if (emit.length && hojas.galicia) {
    const enArchivo = new Set([...hojas.galicia.filas.filter(x => /^\d+$/.test(x.tipo)).map(x => String(Number(x.tipo))), ...(hojas.galicia.bloque || []).map(b => String(Number(b.nro)))]);
    const gal = cuentas.find(x => x.id === 'galicia');
    for (const e of emit) if (!enArchivo.has(e.nro) && gal && e.f > corte('galicia')[1] && !/ANULAD|RECHAZ|REPUDIAD|DEVUELT|CADUCAD/.test(sinAc(e.estado))) chequesNuevos.push({ f: e.f, nro: e.nro, benef: e.benef, imp: e.imp });
    else if (!enArchivo.has(e.nro) && gal && e.f <= corte('galicia')[1] && !/ANULAD|RECHAZ|REPUDIAD|DEVUELT|CADUCAD|PAGAD/.test(sinAc(e.estado))) gal.revisar.push({ id: `galicia:cheque:${e.f}:${cent(e.imp)}:${e.nro}`, tipo: 'cheque', titulo: 'Cheque emitido que no está en el archivo', banco: [{ f: e.f, c: `ECHEQ N.º ${e.nro} · ${e.benef}`, i: -e.imp }], archivo: [], dif: -e.imp });
  }
  // compromisos (renglones futuros del archivo) y cheques propios por vencer
  const compromisos = [], chequesFut = chequesNuevos.map(q => ({ f: q.f, nro: q.nro, benef: q.benef, imp: q.imp }));
  for (const c of CUENTAS) {
    const h = hojas[c.id]; if (!h) continue;
    for (const x of h.filas) {
      if (x.f <= corte(c.id)[1] || x.f > sumarDias(hasta, 200)) continue;
      if (c.cheques && /^\d+$/.test(x.tipo)) { chequesFut.push({ f: x.f, nro: x.tipo, benef: x.det, imp: r2(-x.imp) }); continue; }
      compromisos.push({ f: x.f, cuenta: c.id, moneda: c.moneda, det: x.det, imp: x.imp });
    }
  }
  // cobranzas (R) y pagos (OP) de la semana contra recibos y órdenes de pago
  const recibos = archivos.filter(a => a.tipo === 'recibos').flatMap(leerRecibos);
  const pagos = archivos.filter(a => a.tipo === 'pagos').flatMap(leerPagos);
  const cobranzas = [], pagosSem = [];
  const usadosR = new Set(), usadosOP = new Set();
  for (const c of CUENTAS) {
    const h = hojas[c.id]; if (!h) continue;
    for (const x of h.filas.filter(z => z.f >= desde && z.f <= hasta)) {
      const t = sinAc(x.tipo);
      if (t === 'R') {
        const m = recibos.find(rc => !usadosR.has(rc.nro) && (Math.abs(rc.dep - x.imp) < 1 || Math.abs(rc.total - x.imp) < 1 || Math.abs(rc.mp - x.imp) < 1));
        if (m) usadosR.add(m.nro);
        cobranzas.push({ id: `cob:${c.id}:${x.r}:${cent(x.imp)}`, f: x.f, cuenta: c.id, moneda: c.moneda, cliente: x.det, imp: x.imp, recibo: m ? m.nro : null });
      } else if (t === 'OP') {
        const m = pagos.find(p => !usadosOP.has(p.nro) && (Math.abs(p.transf + x.imp) < 1 || Math.abs(p.total + x.imp) < 1));
        if (m) usadosOP.add(m.nro);
        pagosSem.push({ id: `pag:${c.id}:${x.r}:${cent(x.imp)}`, f: x.f, cuenta: c.id, moneda: c.moneda, prov: x.det, imp: x.imp, op: m ? m.nro : null });
      }
    }
  }
  const cartera = archivos.filter(a => a.tipo === 'cartera').flatMap(leerCartera);
  // renglón propuesto para cada movimiento que no está en el archivo
  const px = contextoPropuestas({ hojas, extractos, recibos, pagos, cartera: [...cartera, ...(sem.carteraAntes || [])], usadosR, usadosOP, cuentas, desde, aprendido: sem.aprendido });
  // varios depósitos en efectivo del mismo día que suman un recibo: es un cliente que pagó en efectivo
  for (const c of cuentas) {
    const g = new Map();
    for (const it of c.revisar) if (it.tipo === 'sin_renglon' && it.banco[0].i > 0 && RE_DEP_BANCO.test(sinAc(it.banco[0].c))) { const k = it.banco[0].f + '|' + sinAc(it.banco[0].c).slice(0, 14); if (!g.has(k)) g.set(k, []); g.get(k).push(it); }
    for (const l of g.values()) {
      const t = cent(l.reduce((a, it) => a + it.banco[0].i, 0)), rs = px.recibos.filter(r => !px.usados.has('r' + r.nro) && [r.dep, r.total].some(v => v && cent(v) === t) && Math.abs(diasEntre(r.f, l[0].banco[0].f)) <= 7);
      if (rs.length === 1) { px.usados.add('r' + rs[0].nro); for (const it of l) it.prop = { det: nroRecCliente(rs[0].cliente), tipo: 'R', por: `Recibo ${rs[0].nro}${l.length > 1 ? ` (suma de ${l.length} depósitos)` : ''}`, seguro: true }; }
    }
  }
  for (const paso of [1, 2]) for (const c of cuentas) for (const it of c.revisar) if (it.tipo === 'sin_renglon' && !(it.prop && it.prop.seguro)) it.prop = proponer(c.id, it.banco[0], px);
  const gal = cuentas.find(x => x.id === 'galicia');
  // datos para "Copiar para tesorería": renglones de la semana y resumen del mes
  const copiar = {};
  for (const c of CUENTAS) {
    const h = hojas[c.id]; if (!h) continue;
    const meses = [...new Set([desde.slice(0, 7), hasta.slice(0, 7)])];
    copiar[c.id] = {
      filas: h.filas.filter(x => x.f >= corte(c.id)[0] && x.f <= corte(c.id)[1]).map(x => ({ r: x.r, f: x.f, tipo: x.tipo, det: x.det, deb: x.deb, cred: x.cred, nota: x.nota })),
      resumen: Object.fromEntries(meses.map(m => [m, (h.resumen[m] || []).map(x => ({ r: x.r, det: x.det, fDeb: String(x.fDeb ?? ''), fCred: String(x.fCred ?? '') }))])),
    };
  }
  return {
    desde, hasta, generado: new Date().toISOString(), avisos,
    archivos: archivos.map(a => ({ nombre: a.nombre, tipo: a.tipo, cuenta: a.cuenta || null })),
    cuentas, compromisos, cheques: { pendientes: gal ? gal.chequesPend : [], futuros: chequesFut }, cartera, cobranzas, pagos: pagosSem, copiar, chequesNuevos, aprendido: px.aprendido, descripciones: px.descripciones,
  };
}

// ---------------------------------------------------------------------------
//  Depósitos en efectivo contra lo que salió de la caja fuerte de cada local (Shares)
//  deps: [{ id, f, imp, nombre? }] (nombre: el local escrito en el archivo) · egs: [{ id, local, f, imp, det }]
//  Orden: importe igual → un egreso depositado en 2 o 3 veces → varios egresos en un depósito → mismo local con diferencia.
//  Si hay más de un candidato igual de bueno, no se elige: queda para mirar.
// ---------------------------------------------------------------------------
const RE_DEP = /^DEP[OÓ]SITO.*EFECTIVO|^DEP\.? ?EFECT/i;
const RE_COMUN = /^(DEL?|LAS?|LOS|EL|AV|MDP|CBA|MZA|SHOPPING|PASEO|LOCAL|VER|NUEVOCENTRO|ISLA|I{1,3})$/;
const palabras = (t) => sinAc(t).split(/[^A-Z0-9]+/).filter(w => w && !RE_COMUN.test(w));
function mismoLocal(a, b) { const A = palabras(a), B = palabras(b); if (!A.length || !B.length) return false; return A.every(w => B.includes(w)) || B.every(w => A.includes(w)); }
const nombreDep = (det) => { const m = String(det || '').match(/efect(?:ivo|\.)?\s*[-–]?\s*(.*)$/i); const n = m ? m[1].trim() : ''; return /^ver local$/i.test(n) ? '' : n; };
function cruzarDepositos(deps, egs, desde = '') {
  const D = deps.map(d => ({ ...d, c: cent(d.imp) })), E = egs.map(e => ({ ...e, c: cent(e.imp) }));
  const out = new Map(), usado = new Set();
  // primero lo que salió dentro de la semana; lo anterior pudo haberse depositado antes, así que va al final
  let piso = desde;
  // el egreso se registra hasta 4 días antes del depósito o hasta 2 después (a veces se anota tarde)
  const dist = (d, e) => { const n = diasEntre(e.f, d.f); return n >= 0 ? n : -n * 1.5; };
  const enVentana = (d, e) => { const n = diasEntre(e.f, d.f); return n <= 4 && n >= -2; };
  const libreD = () => D.filter(d => !out.has(d.id)), libreE = () => E.filter(e => !usado.has(e.id) && e.f >= piso);
  const poner = (ds, es, como, extra = {}) => { for (const d of ds) out.set(d.id, { como, local: es[0].local, egresos: es.map(e => e.id), junto: ds.map(z => z.id), ...extra }); es.forEach(e => usado.add(e.id)); };
  const mejor = (cands) => { cands.sort((a, b) => a.p - b.p); return cands.length && (cands.length === 1 || cands[0].p < cands[1].p || cands[0].e.local === cands[1].e.local) ? cands[0] : null; };
  // combinaciones de 2 o 3 que suman exacto
  const combos = (xs, obj) => { const r = []; for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) { const s = xs[i].c + xs[j].c; if (s === obj) r.push([xs[i], xs[j]]); else if (s < obj) for (let k = j + 1; k < xs.length; k++) if (s + xs[k].c === obj) r.push([xs[i], xs[j], xs[k]]); } return r; };
  const claveC = (ds) => ds.map(z => z.c).sort().join('+');
  for (const minimo of desde ? [desde, ''] : ['']) {
  piso = minimo;
  // 1) mismo importe; primero los que tienen el local escrito
  for (const conNombre of [true, false]) for (let vuelta = 0, hubo = true; hubo && vuelta < 5; vuelta++) {
    hubo = false;
    for (const d of libreD()) {
      if (!!d.nombre !== conNombre) continue;
      const m = mejor(libreE().filter(e => e.c === d.c && enVentana(d, e) && (!d.nombre || mismoLocal(d.nombre, e.local))).map(e => ({ e, p: dist(d, e) })));
      if (m) { poner([d], [m.e], 'igual'); hubo = true; }
    }
  }
  for (const e of libreE().sort((a, b) => b.c - a.c)) {
    // 2) un egreso en varios depósitos de la misma cuenta y el mismo día
    const g = new Map(); for (const d of libreD()) if (enVentana(d, e) && (!d.nombre || mismoLocal(d.nombre, e.local))) { const k = d.cuenta + '|' + d.f; if (!g.has(k)) g.set(k, []); g.get(k).push(d); }
    let cs = [...g.values()].flatMap(xs => combos(xs, e.c));
    if (cs.some(c => c.length === 2)) cs = cs.filter(c => c.length === 2);
    const dif = new Set(cs.map(claveC));
    if (dif.size === 1) poner(cs[0], [e], 'partido');
    else if (dif.size > 1) e.dudas = cs.length;
  }
  for (const d of libreD()) {
    // 3) varios egresos del mismo local en un depósito
    const g = new Map(); for (const e of libreE()) if (enVentana(d, e) && (!d.nombre || mismoLocal(d.nombre, e.local))) { if (!g.has(e.local)) g.set(e.local, []); g.get(e.local).push(e); }
    const cs = [...g.values()].flatMap(xs => combos(xs, d.c));
    if (cs.length === 1) poner([d], cs[0], 'junto');
  }
  for (const d of libreD()) {
    // 3 bis) dos locales vecinos que depositan juntos (Torreón del Monje y Torreón Góndola)
    const pal = (n) => sinAc(n).split(' ')[0], g = new Map();
    for (const e of libreE()) if (!d.nombre && enVentana(d, e) && pal(e.local).length >= 5) { const k = pal(e.local) + '|' + e.f; if (!g.has(k)) g.set(k, []); g.get(k).push(e); }
    const cs = [...g.values()].flatMap(xs => combos(xs, d.c)).filter(c => new Set(c.map(e => e.local)).size > 1);
    if (cs.length === 1) { const l = [...new Set(cs[0].sort((a, b) => b.c - a.c).map(e => e.local))]; poner([d], cs[0], 'junto', { local: l.join(' y ') }); }
  }
  }
  for (const d of libreD()) {
    // 4) el local está escrito pero el importe no es el mismo
    if (!d.nombre) continue;
    const m = mejor(libreE().filter(e => enVentana(d, e) && mismoLocal(d.nombre, e.local) && Math.abs(e.c - d.c) <= Math.max(d.c, e.c) * 0.15).map(e => ({ e, p: Math.abs(e.c - d.c) })));
    if (m) poner([d], [m.e], 'diferencia', { dif: r2((d.c - m.e.c) / 100) });
  }
  // candidatos para los que quedaron sin definir
  const dudas = {};
  for (const d of libreD()) { const cs = libreE().filter(e => e.c === d.c && enVentana(d, e)); if (cs.length) dudas[d.id] = [...new Set(cs.map(e => e.local))]; }
  return { cruces: Object.fromEntries(out), dudas, sobran: libreE().map(({ c, ...e }) => e) };
}

// ---------------------------------------------------------------------------
//  Foto del archivo: último "Saldo ok" de cada cuenta, lo que viene después y las descripciones que se usan.
//  Alimenta "Próximos días" y la lista de detalles al cargar movimientos.
// ---------------------------------------------------------------------------
function fotoLibro(datos) {
  const wb = XL().read(datos, { type: 'array', cellDates: false });
  const ctas = {};
  for (const c of CUENTAS) {
    const h = leerHoja(wb, c.hoja); if (!h) continue;
    const mk = h.marcadores.filter(m => m.f && m.saldo !== null).pop() || null;
    const filas = mk ? h.filas.filter(x => x.r > mk.r) : [];
    const chq = c.cheques ? (h.bloque || []) : [];
    const pend = r2(chq.reduce((a, x) => a + x.imp, 0));
    // descripciones: se agrupan las que solo cambian en números o fechas; queda la más nueva
    const dets = new Map();
    for (const x of h.filas) {
      if (!x.det || x.det.length < 3 || (c.cheques && /^\d{5,}$/.test(x.tipo))) continue;
      const k = sinAc(x.det).replace(/\d+/g, '#');
      const d = dets.get(k) || { det: x.det, n: 0, f: '', tipo: '', s: 1 };
      d.n++; const tope = mk ? sumarDias(mk.f, 31) : '9999'; if (!d.f || (x.f <= tope ? (x.f >= d.f || d.f > tope) : x.f < d.f)) { d.f = x.f; d.det = x.det; d.tipo = x.tipo; d.s = x.imp < 0 ? -1 : 1; }
      dets.set(k, d);
    }
    const lista = [...dets.values()].sort((a, b) => b.n - a.n || b.f.localeCompare(a.f)).slice(0, 250).map(d => [d.det, d.n, d.s, /^\d{5,}$/.test(d.tipo) ? '' : d.tipo]);
    ctas[c.id] = { marca: mk ? mk.f : null, saldo: mk ? r2(mk.saldo + pend) : null, pend,
      filas: filas.map(x => [x.f, x.tipo, x.det, x.imp]), cheques: chq.map(x => [x.f, x.nro, x.benef, x.imp, x.vencido ? 1 : 0]), dets: lista };
  }
  return ctas;
}

const RE_DEP_BANCO = /^(DEP\.? ?EFVO|DEPOSITO EN EFECTIVO|DEPOSITO EFVO|DEPOSITO POR CAJA|DEPOSITO AUT|DEP\.? ?INTER|EFECTIVO$)/;
const Motor = { VERSION: '1.6.0', repasar, detHaberes, ES_HABERES, faltaClasificar, claveDe, RE_DEP_BANCO, leerRecibos, leerPagos, leerCartera, leerEmitidos, proponer, contextoPropuestas, aprender, cuitDe, CUENTAS, fotoLibro, cruzarDepositos, nombreDep, RE_DEP, cuentaPorId, NOMBRE_CAT, CATS_COMEX, leerArchivo, leerExtracto, leerHoja, conciliarCuenta, conciliarSemana, semanaPorDefecto, categoria, renglonDe, num, fecha, sumarDias, diasEntre, cent, r2 };
if (typeof module === 'object' && module.exports) module.exports = Motor;
else raiz.Motor = Motor;
})(typeof window !== 'undefined' ? window : globalThis);
