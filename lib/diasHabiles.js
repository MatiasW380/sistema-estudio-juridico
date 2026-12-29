// lib/diasHabiles.js
// Días hábiles judiciales de Córdoba y detección de plazos en decretos.
// Sirve en el navegador y en el servidor (sin dependencias).
//
// Inhábiles que se consideran:
//  - sábados y domingos
//  - feria judicial de enero (todo el mes)
//  - feriados nacionales (Ley 27.399) cargados abajo
//  - los días extra que cargue el usuario (feria de julio, asuetos del TSJ,
//    días no laborables con fines turísticos, etc.), guardados en la hoja
//    "Dias_Inhabiles".

// Feriados nacionales con fecha definida. 2027: Ley 27.399 con los traslados
// legales; el 20/11/2027 (sábado) todavía no tiene traslado decretado y los
// días turísticos 2027 no están publicados: se cargan como días extra.
export const FERIADOS = {
  '2026-12-08': 'Inmaculada Concepción de María',
  '2026-12-25': 'Navidad',
  '2027-01-01': 'Año Nuevo',
  '2027-02-08': 'Carnaval',
  '2027-02-09': 'Carnaval',
  '2027-03-24': 'Día de la Memoria',
  '2027-03-26': 'Viernes Santo',
  '2027-04-02': 'Día del Veterano y Caídos en Malvinas',
  '2027-05-01': 'Día del Trabajador',
  '2027-05-25': 'Revolución de Mayo',
  '2027-06-20': 'Paso a la Inmortalidad de Belgrano',
  '2027-06-21': 'Paso a la Inmortalidad de Güemes (trasladado)',
  '2027-07-09': 'Día de la Independencia',
  '2027-08-16': 'Paso a la Inmortalidad de San Martín (trasladado)',
  '2027-10-11': 'Día del Respeto a la Diversidad Cultural (trasladado)',
  '2027-12-08': 'Inmaculada Concepción de María',
  '2027-12-25': 'Navidad',
};

const ULTIMO_ANIO_CARGADO = 2027;

const pad = (n) => String(n).padStart(2, '0');
export const aISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const deISO = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
};
export const isoADDMM = (iso) => {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

// Convierte "DD/MM/AAAA" o "AAAA-MM-DD" a ISO
export const aISODesdeTexto = (t) => {
  const s = String(t || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${pad(m[2])}-${pad(m[1])}`;
  }
  return '';
};

/**
 * extras: [{ desde: 'AAAA-MM-DD', hasta: 'AAAA-MM-DD', motivo }]
 * Devuelve el motivo si el día es inhábil, o null si es hábil.
 */
export function motivoInhabil(iso, extras = []) {
  const d = deISO(iso);
  const dow = d.getDay();
  if (dow === 0) return 'Domingo';
  if (dow === 6) return 'Sábado';
  if (d.getMonth() === 0) return 'Feria judicial de enero';
  if (FERIADOS[iso]) return FERIADOS[iso];
  for (const e of extras) {
    const desde = e.desde || e.fecha;
    const hasta = e.hasta || desde;
    if (desde && iso >= desde && iso <= hasta) return e.motivo || 'Día inhábil';
  }
  return null;
}

/**
 * Suma N días a partir del día SIGUIENTE a "desde".
 * habiles=true: solo cuenta días hábiles. Si el vencimiento corrido cae en
 * inhábil, se corre al primer hábil siguiente.
 * Devuelve { fecha, salteados: [{fecha, motivo}], avisos: [] }
 */
export function calcularVencimiento(desdeISO, dias, { habiles = true, extras = [] } = {}) {
  const n = Math.max(0, parseInt(dias, 10) || 0);
  const avisos = [];
  if (!desdeISO || n === 0) return { fecha: desdeISO || '', salteados: [], avisos };
  const d = deISO(desdeISO);
  const salteados = [];
  let contados = 0;
  let guard = 0;
  while (contados < n && guard < 800) {
    guard += 1;
    d.setDate(d.getDate() + 1);
    const iso = aISO(d);
    if (!habiles) { contados += 1; continue; }
    const motivo = motivoInhabil(iso, extras);
    if (motivo) {
      if (motivo !== 'Sábado' && motivo !== 'Domingo') salteados.push({ fecha: iso, motivo });
    } else {
      contados += 1;
    }
  }
  if (!habiles) {
    while (motivoInhabil(aISO(d), extras) && guard < 900) { guard += 1; d.setDate(d.getDate() + 1); }
  }
  const fecha = aISO(d);

  const desdeAnio = deISO(desdeISO).getFullYear();
  if (deISO(fecha).getFullYear() > ULTIMO_ANIO_CARGADO || desdeAnio > ULTIMO_ANIO_CARGADO) {
    avisos.push(`Los feriados posteriores a ${ULTIMO_ANIO_CARGADO} no están cargados: revisá la fecha.`);
  }
  // ¿El cómputo atraviesa julio sin feria de invierno cargada?
  const tocaJulio = (() => {
    const a = deISO(desdeISO); const b = deISO(fecha);
    for (let x = new Date(a); x <= b; x.setDate(x.getDate() + 1)) if (x.getMonth() === 6) return x.getFullYear();
    return null;
  })();
  if (tocaJulio && !extras.some((e) => String(e.desde || '').startsWith(`${tocaJulio}-07`))) {
    avisos.push(`El plazo pasa por julio de ${tocaJulio} y no hay feria de invierno cargada: agregala en "Días inhábiles" cuando el TSJ la fije.`);
  }
  return { fecha, salteados, avisos };
}

// ============================================================
// DETECCIÓN DE PLAZOS Y AUDIENCIAS EN EL TEXTO DE UN DECRETO
// ============================================================

const NUMEROS = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, veinticinco: 25, treinta: 30, cuarenta: 40, sesenta: 60, noventa: 90,
};
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const MOTIVOS = [
  [/traslado/, 'Traslado'],
  [/emplac|emplaz/, 'Emplazamiento'],
  [/intim/, 'Intimación'],
  [/vista/, 'Vista'],
  [/cit(e|a)se|citacion/, 'Citación'],
  [/acompan|acredit|adjunt/, 'Acompañar / acreditar'],
  [/apel|recurs/, 'Recurso'],
  [/manifest|exprese|expida/, 'Manifestarse'],
  [/subsan|cumplimente|complete/, 'Cumplimentar'],
];

function motivoDesdeContexto(contexto) {
  const c = sinAcentos(contexto).toLowerCase();
  // el motivo más cercano a la cifra (buscando hacia atrás)
  let mejor = null;
  for (const [re, etiqueta] of MOTIVOS) {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(c))) if (!mejor || m.index > mejor.pos) mejor = { pos: m.index, etiqueta };
  }
  return mejor ? mejor.etiqueta : 'Plazo';
}

/**
 * Busca plazos ("por el término de cinco (5) días") y audiencias
 * ("audiencia ... para el día 12 de marzo de 2027 a las 10:00 hs").
 * fechaBaseISO: fecha del decreto (para inferir el año de la audiencia).
 * Devuelve [{ tipo: 'Plazo'|'Audiencia', dias, habiles, fecha, hora, titulo, frase }]
 */
export function detectarPlazos(textoOriginal, fechaBaseISO = '') {
  const texto = String(textoOriginal || '').replace(/\s+/g, ' ');
  const plano = sinAcentos(texto).toLowerCase();
  const res = [];
  const vistos = new Set();

  const reDias = /(?:plazo|termino|lapso)\s+(?:legal\s+)?de\s+(?:([a-z]+)\s*)?(?:\(\s*(\d{1,3})\s*\)\s*)?(dias?|horas)(\s+(?:habiles|corridos))?|dentro\s+(?:del\s+(?:plazo|termino)\s+de\s+|de\s+(?:los\s+)?)(?:([a-z]+)\s*)?(?:\(\s*(\d{1,3})\s*\)\s*)?(dias?|horas)(\s+(?:habiles|corridos))?/g;
  let m;
  while ((m = reDias.exec(plano))) {
    const palabra = m[1] || m[5];
    const cifra = m[2] || m[6];
    const unidad = m[3] || m[7];
    const tipoDias = (m[4] || m[8] || '').trim();
    let n = cifra ? parseInt(cifra, 10) : NUMEROS[palabra];
    if (!n && /^\d+$/.test(palabra || '')) n = parseInt(palabra, 10);
    if (!n || n > 120) continue;
    if (unidad === 'horas') continue; // plazos en horas: no se calculan automáticamente
    const inicio = Math.max(0, m.index - 160);
    const contexto = plano.slice(inicio, m.index);
    const motivo = motivoDesdeContexto(contexto);
    const clave = `P-${n}-${motivo}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    // la frase arranca al principio de la oración (como mucho 160 caracteres antes)
    let fraseIni = Math.max(0, m.index - 160);
    const corte = texto.slice(fraseIni, m.index).search(/[.;]\s+(?=[A-ZÁÉÍÓÚÑ])[^.;]*$/);
    if (corte !== -1) fraseIni += corte + 1;
    while (texto[fraseIni] === ' ') fraseIni += 1;
    let fraseFin = Math.min(texto.length, m.index + m[0].length + 100);
    const finOracion = texto.slice(m.index + m[0].length, fraseFin).search(/[.;](\s|$)/);
    if (finOracion !== -1) fraseFin = m.index + m[0].length + finOracion + 1;
    res.push({
      tipo: 'Plazo',
      dias: n,
      habiles: tipoDias !== 'corridos',
      titulo: `${motivo} – ${n} día${n === 1 ? '' : 's'}${tipoDias === 'corridos' ? ' corridos' : ' hábiles'}`,
      frase: `${fraseIni > 0 ? '…' : ''}${texto.slice(fraseIni, fraseFin).trim()}${fraseFin < texto.length ? '…' : ''}`,
    });
  }

  const reAud = /audiencia[^;]{0,200}?\bdia\s+(?:[a-z]+\s+)?(\d{1,2})(?:\s*(?:\(\s*\d{1,2}\s*\))?\s+de\s+([a-z]+)(?:\s+(?:de(?:l)?\s+)?(?:(?:ano|corriente)\s+)?(\d{4}))?|\s*\/\s*(\d{1,2})\s*\/\s*(\d{2,4}))(?:[^.;]{0,60}?\ba\s+las\s+(\d{1,2})(?:\s*[:.]\s*(\d{2}))?)?/g;
  while ((m = reAud.exec(plano))) {
    const dia = parseInt(m[1], 10);
    const mes = m[2] ? MESES[m[2]] : parseInt(m[4], 10);
    if (!mes || !dia || dia > 31 || mes > 12) continue;
    let anio = m[3] ? parseInt(m[3], 10) : m[5] ? parseInt(m[5].length === 2 ? `20${m[5]}` : m[5], 10) : null;
    if (!anio) {
      const base = fechaBaseISO ? deISO(fechaBaseISO) : new Date();
      anio = base.getFullYear();
      const candidata = new Date(anio, mes - 1, dia, 12);
      if (candidata < base) anio += 1;
    }
    const fecha = `${anio}-${pad(mes)}-${pad(dia)}`;
    const hora = m[6] ? `${pad(m[6])}:${m[7] || '00'}` : '';
    const clave = `A-${fecha}-${hora}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    const fraseFin = Math.min(texto.length, m.index + m[0].length + 20);
    const ctx = plano.slice(m.index, m.index + 80);
    const clase = /concilia/.test(ctx) ? 'de conciliación' : /vista de causa/.test(ctx) ? 'de vista de causa' : /prelim/.test(ctx) ? 'preliminar' : /comparendo/.test(ctx) ? '(comparendo)' : '';
    res.push({
      tipo: 'Audiencia',
      fecha,
      hora,
      titulo: `Audiencia ${clase}`.trim(),
      frase: `${texto.slice(m.index, fraseFin).trim()}${fraseFin < texto.length ? '…' : ''}`,
    });
  }
  return res;
}
