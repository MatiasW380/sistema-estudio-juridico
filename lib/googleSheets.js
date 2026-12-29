// lib/googleSheets.js
// Módulo de conexión con Google Sheets y Google Drive (sin googleapis, compatible con Next/Vercel)

const SHEETS_ID = '17YFhMlCPE8AkXJG4Pw6PyzvJuwGgXWKpNc8RTIc7Drc';
const ROOT_FOLDER_ID = '1YwxPvkNfV9-U2FhcrcBrEHrfO-4oxty7';

// ============================================================
// FUNCIONES AUXILIARES
// ============================================================

/**
 * Normaliza una fila para la hoja Agenda a exactamente 17 columnas (A→Q)
 */
export function normalizarFilaAgenda(fila) {
  if (!Array.isArray(fila)) fila = [];
  if (fila.length > 17) fila = fila.slice(0, 17);
  while (fila.length < 17) fila.push('');
  return fila;
}

/**
 * Convierte cualquier entrada (2026-08-03, fecha de Sheets, etc) a DD/MM/AAAA
 */
export function formatearFechaArgentina(fecha) {
  if (!fecha) return '';
  const str = String(fecha).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;

  const soloFecha = str.split('T')[0];
  const partes = soloFecha.split('-');
  if (partes.length === 3) {
    const [anio, mes, dia] = partes;
    return `${dia}/${mes}/${anio}`;
  }
  return str;
}

/**
 * Convierte DD/MM/AAAA a YYYY-MM-DD para guardar en Sheets/DB (sin new Date())
 */
export function parsearFechaArgentina(fecha) {
  if (!fecha) return '';
  const str = String(fecha).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  const partes = str.split('/');
  if (partes.length === 3) {
    const [dia, mes, anio] = partes;
    return `${anio}-${mes}-${dia}`;
  }
  return str;
}

/**
 * Obtener la fecha de HOY en formato YYYY-MM-DD (sin desfase UTC)
 */
export function getFechaHoyISO() {
  const hoy = new Date();
  const anio = hoy.getFullYear();
  const mes = String(hoy.getMonth() + 1).padStart(2, '0');
  const dia = String(hoy.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

/**
 * Devuelve un objeto Date local a partir de una fecha sin sufrir desfase UTC
 */
function getFechaObj(fechaStr) {
  if (!fechaStr) return new Date(0);
  const isoStr = parsearFechaArgentina(fechaStr);
  if (typeof isoStr !== 'string' || !isoStr.includes('-')) return new Date(0);
  const partes = isoStr.split('-');
  if (partes.length === 3) {
    return new Date(parseInt(partes[0]), parseInt(partes[1]) - 1, parseInt(partes[2]));
  }
  return new Date(0);
}

/**
 * Parseo robusto de usuarios compartidos
 */
function parseCompartidos(compartidosStr) {
  if (!compartidosStr) return [];
  return compartidosStr
    .split(',')
    .map((email) => (email || '').trim().toLowerCase())
    .filter((email) => email !== '');
}

function normalizeEmail(value) {
  return (value || '').toString().trim().toLowerCase();
}

/**
 * Verifica si un objeto es visible para un usuario
 */
function esVisibleParaUsuario(obj, usuario) {
  if (!usuario) return true;

  const usuarioLower = normalizeEmail(usuario);
  const creadoPor = normalizeEmail(obj.Creado_Por || '');

  if (creadoPor === usuarioLower) return true;

  const compartidos = parseCompartidos(obj.Usuarios_Compartidos || obj.Compartido_Con || '');
  return compartidos.includes(usuarioLower);
}

function rowToObject(headers, row) {
  const obj = {};
  headers.forEach((h, idx) => {
    obj[h] = row[idx] || '';
  });
  return obj;
}

// ============================================================
// AUTENTICACIÓN Y TOKENS
// ============================================================

/**
 * Obtiene un token de acceso para Google APIs usando Cuenta de Servicio
 * desde process.env.GOOGLE_SERVICE_ACCOUNT (JSON string)
 */
let _tokenCache = { token: null, exp: 0 };

export async function getAccessToken() {
  try {
    // Reutiliza el token mientras no esté por vencer: antes se pedía uno
    // nuevo en CADA lectura de hoja y Google terminaba limitando/rechazando
    // (la hoja volvía vacía y parecía que no había credenciales ni datos).
    if (_tokenCache.token && Date.now() < _tokenCache.exp) {
      return _tokenCache.token;
    }

    if (!process.env.GOOGLE_SERVICE_ACCOUNT) {
      console.error('❌ GOOGLE_SERVICE_ACCOUNT no está definida');
      return null;
    }

    const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
    const { client_email, private_key } = credentials || {};

    if (!client_email || !private_key) {
      console.error('❌ Credenciales incompletas en GOOGLE_SERVICE_ACCOUNT');
      return null;
    }

    const jwt = require('jsonwebtoken');
    const now = Math.floor(Date.now() / 1000);

    const payload = {
      iss: client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    };

    const assertion = jwt.sign(payload, private_key, { algorithm: 'RS256' });

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!response.ok) {
      console.error('❌ Error token:', response.status, await response.text());
      return null;
    }

    const data = await response.json();
    _tokenCache = {
      token: data.access_token,
      exp: Date.now() + Math.max(60, (data.expires_in || 3600) - 120) * 1000,
    };
    return data.access_token;
  } catch (error) {
    console.error('❌ Error al obtener token de acceso:', error.message);
    return null;
  }
}

// ============================================================
// FUNCIONES BASE DE LECTURA/ESCRITURA
// ============================================================

/**
 * Lee los datos de una hoja específica
 */
// ============================================================
// CACHE DE LECTURAS
// Cada hoja leída se guarda en memoria junto con la "fecha de última
// modificación" del archivo en Drive. Antes de reutilizarla se consulta esa
// fecha (una llamada liviana a Drive, memorizada 1 segundo): si nadie tocó la
// planilla, se devuelve lo guardado sin volver a bajar la hoja entera. Si la
// planilla cambió (desde LexHub o editándola a mano), se vuelve a leer.
// Además, cualquier escritura hecha desde este servidor borra el cache.
// ============================================================

const cacheHojas = new Map(); // nombre -> { valores, modificado }
let modificadoMemo = { valor: null, hasta: 0 };

function invalidarCacheHojas() {
  cacheHojas.clear();
  modificadoMemo = { valor: null, hasta: 0 };
}

// Toda escritura a Google (PUT/POST/PATCH/DELETE) desde este proceso invalida
// el cache, incluso las que hacen otras APIs con fetch directo.
if (typeof globalThis.fetch === 'function' && !globalThis.__lexhubFetchCache) {
  const fetchOriginal = globalThis.fetch.bind(globalThis);
  globalThis.__lexhubFetchCache = true;
  globalThis.fetch = (recurso, opciones) => {
    try {
      const url = typeof recurso === 'string' ? recurso : (recurso?.url || String(recurso));
      const metodo = String(opciones?.method || recurso?.method || 'GET').toUpperCase();
      if (metodo !== 'GET' && metodo !== 'HEAD' && url.includes('googleapis.com') && !url.includes('oauth2')) {
        invalidarCacheHojas();
      }
    } catch { /* nunca bloquear el pedido */ }
    return fetchOriginal(recurso, opciones);
  };
}

async function fechaModificacionPlanilla(token) {
  const ahora = Date.now();
  if (modificadoMemo.valor && ahora < modificadoMemo.hasta) return modificadoMemo.valor;
  try {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${SHEETS_ID}?fields=modifiedTime&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return null;
    const { modifiedTime } = await r.json();
    if (!modifiedTime) return null;
    modificadoMemo = { valor: modifiedTime, hasta: ahora + 1000 };
    return modifiedTime;
  } catch {
    return null;
  }
}

function copiarFilas(valores) {
  return valores.map((fila) => (Array.isArray(fila) ? fila.slice() : fila));
}

export async function readSheet(sheetName) {
  let modificado = null;
  try {
    const token = await getAccessToken();
    if (token) {
      modificado = await fechaModificacionPlanilla(token);
      const enCache = cacheHojas.get(sheetName);
      if (modificado && enCache && enCache.modificado === modificado) {
        return copiarFilas(enCache.valores);
      }
    }
  } catch { /* si falla el chequeo, se lee normalmente */ }

  const valores = await leerHojaDeGoogle(sheetName);
  // Solo se guarda si la lectura trajo algo y se conoce la fecha tomada ANTES
  // de leer (si alguien escribió mientras tanto, la próxima vez no coincide).
  if (modificado && valores.length > 0) {
    cacheHojas.set(sheetName, { valores: copiarFilas(valores), modificado });
  }
  return valores;
}

async function leerHojaDeGoogle(sheetName) {
  // Reintenta ante errores transitorios de Google (cuota 429 / 5xx) para no
  // devolver una hoja "vacía" por un fallo momentáneo.
  const MAX_INTENTOS = 3;
  for (let intento = 1; intento <= MAX_INTENTOS; intento += 1) {
    try {
      const token = await getAccessToken();
      if (!token) {
        console.error(`❌ readSheet(${sheetName}): sin token (intento ${intento})`);
      } else {
        const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${sheetName}`;
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (response.ok) {
          const data = await response.json();
          return data.values || [];
        }

        console.error(`❌ Error al leer ${sheetName} (intento ${intento}):`, response.status, await response.text());
        const transitorio = response.status === 429 || response.status >= 500;
        if (!transitorio) return [];
      }
    } catch (error) {
      console.error(`❌ readSheet(${sheetName}) (intento ${intento}):`, error.message);
    }
    if (intento < MAX_INTENTOS) {
      await new Promise((r) => setTimeout(r, 400 * intento));
    }
  }
  return [];
}

/**
 * Actualiza varias celdas sueltas de una hoja en una sola llamada.
 * updates: [{ rango: 'Actuaciones!F12', valor: 'texto' }, ...]
 */
export async function actualizarCeldas(updates, valueInputOption = 'RAW') {
  if (!updates || updates.length === 0) return true;
  const token = await getAccessToken();
  if (!token) return false;
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      valueInputOption,
      data: updates.map((u) => ({ range: u.rango, values: [[u.valor]] })),
    }),
  });
  if (!response.ok) {
    console.error('❌ actualizarCeldas:', response.status, (await response.text()).slice(0, 300));
    return false;
  }
  return true;
}

/**
 * Con PUT a un rango exacto (a diferencia del append) Google NO agrega filas:
 * si la hoja ya llegó al final de su grilla, el guardado falla. Esta función
 * agrega filas a la grilla cuando hacen falta.
 */
async function asegurarFilasEnHoja(token, sheetName, hastaFila) {
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const metaRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}?fields=sheets.properties`, { headers: auth });
  if (!metaRes.ok) return false;
  const hoja = (await metaRes.json()).sheets?.find((h) => h.properties?.title === sheetName);
  if (!hoja) return false;
  const filasActuales = hoja.properties.gridProperties?.rowCount || 0;
  if (filasActuales >= hastaFila) return true;
  const faltan = hastaFila - filasActuales + 500; // margen para no repetirlo en cada guardado
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}:batchUpdate`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ requests: [{ appendDimension: { sheetId: hoja.properties.sheetId, dimension: 'ROWS', length: faltan } }] }),
  });
  if (!r.ok) console.error(`❌ No se pudieron agregar filas a ${sheetName}:`, r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

/**
 * Agrega una o más filas a una hoja específica
 */
export async function appendToSheet(sheetName, values) {
  try {
    const token = await getAccessToken();
    if (!token) {
      console.error('❌ No se pudo obtener token de acceso');
      return false;
    }

    if (!Array.isArray(values)) {
      console.error('❌ values debe ser un array');
      return false;
    }

    let rows = values;
    if (!Array.isArray(rows[0])) rows = [rows];

    // PARA AGENDA: Usar PUT con rango exacto en lugar de append
    if (sheetName === 'Agenda') {
      rows = rows.map((fila) => normalizarFilaAgenda(fila));
      
      // Leer la hoja para saber en qué fila insertar
      const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/Agenda!A:A`;
      const readResponse = await fetch(readUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      
      if (!readResponse.ok) {
        console.error('❌ Error al leer Agenda:', readResponse.status);
        return false;
      }
      
      const readData = await readResponse.json();
      const existingRows = readData.values ? readData.values.length : 0;
      const insertRow = existingRows + 1;
      
      // Especificar el rango EXACTO donde insertar (A:Q = 17 columnas)
      await asegurarFilasEnHoja(token, 'Agenda', insertRow + rows.length - 1);
      const range = `Agenda!A${insertRow}:Q${insertRow + rows.length - 1}`;
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${range}?valueInputOption=USER_ENTERED`;
      
      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: rows }),
      });
      
      if (!response.ok) {
        console.error('❌ Error en appendToSheet (Agenda):', response.status, await response.text());
        return false;
      }
      
      return true;
    }

    // PARA CLIENTES_Y_EXPEDIENTES: Usar PUT con rango exacto (A:L = 12 columnas)
    if (sheetName === 'Clientes_y_Expedientes') {
      // Normalizar fila a 12 columnas
      rows = rows.map((fila) => {
        if (!Array.isArray(fila)) fila = [];
        if (fila.length > 12) fila = fila.slice(0, 12);
        while (fila.length < 12) fila.push('');
        return fila;
      });
      
      // Leer la hoja para saber en qué fila insertar
      const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/Clientes_y_Expedientes!A:A`;
      const readResponse = await fetch(readUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      
      if (!readResponse.ok) {
        console.error('❌ Error al leer Clientes_y_Expedientes:', readResponse.status);
        return false;
      }
      
      const readData = await readResponse.json();
      const existingRows = readData.values ? readData.values.length : 0;
      const insertRow = existingRows + 1;
      
      // Especificar el rango EXACTO donde insertar (A:L = 12 columnas)
      await asegurarFilasEnHoja(token, 'Clientes_y_Expedientes', insertRow + rows.length - 1);
      const range = `Clientes_y_Expedientes!A${insertRow}:L${insertRow + rows.length - 1}`;
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${range}?valueInputOption=USER_ENTERED`;
      
      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: rows }),
      });
      
      if (!response.ok) {
        console.error('❌ Error en appendToSheet (Clientes_y_Expedientes):', response.status, await response.text());
        return false;
      }
      
      return true;
    }

    // PARA ACTUACIONES: PUT con rango exacto. El append automático de Google
    // detecta "la tabla" y, si hay una celda suelta a la derecha (p. ej. en
    // "Importante"), empieza a escribir desplazado hacia la derecha.
    if (sheetName === 'Actuaciones') {
      const COLUMNAS = 15; // A:O (hasta Categoria_Manual)
      rows = rows.map((fila) => {
        if (!Array.isArray(fila)) fila = [];
        fila = fila.slice(0, COLUMNAS);
        while (fila.length < COLUMNAS) fila.push('');
        return fila;
      });

      const readResponse = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/Actuaciones!A:A`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!readResponse.ok) {
        console.error('❌ Error al leer Actuaciones:', readResponse.status);
        return false;
      }
      const colA = (await readResponse.json()).values || [];
      // Primera fila libre = después de la última con ID en la columna A
      let ultima = 1;
      for (let i = colA.length - 1; i >= 0; i -= 1) {
        if (colA[i] && String(colA[i][0] || '').trim() !== '') { ultima = i + 1; break; }
      }
      const insertRow = ultima + 1;
      await asegurarFilasEnHoja(token, 'Actuaciones', insertRow + rows.length - 1);
      const range = `Actuaciones!A${insertRow}:O${insertRow + rows.length - 1}`;
      const response = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${range}?valueInputOption=USER_ENTERED`,
        { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ values: rows }) },
      );
      if (!response.ok) {
        console.error('❌ Error en appendToSheet (Actuaciones):', response.status, await response.text());
        return false;
      }
      return true;
    }

    // Para otras hojas: mantener el append original
    let range = sheetName;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: rows }),
    });

    if (!response.ok) {
      console.error('❌ Error en appendToSheet:', response.status, await response.text());
      return false;
    }

    return true;
  } catch (error) {
    console.error('❌ appendToSheet:', error.message);
    return false;
  }
}

// ============================================================
// AGENDA Y EVENTOS
// ============================================================

export async function getAgenda(filtros = {}) {
  const { numeroSAC, cliente, tipo, estado, fechaInicio, fechaFin, usuario } = filtros;

  const rows = await readSheet('Agenda');
  if (rows.length < 2) return [];

  const headers = rows[0];
  let eventos = rows.slice(1).map((row) => rowToObject(headers, normalizarFilaAgenda(row)));

  if (numeroSAC) eventos = eventos.filter((e) => e.Numero_SAC === numeroSAC);
  if (cliente) eventos = eventos.filter((e) => (e.Cliente || '').toLowerCase().includes(cliente.toLowerCase()));
  if (tipo && tipo !== 'Todos') eventos = eventos.filter((e) => e.Tipo === tipo);
  if (estado && estado !== 'Todos') eventos = eventos.filter((e) => e.Estado === estado);
  if (fechaInicio) eventos = eventos.filter((e) => e.Fecha && e.Fecha >= fechaInicio);
  if (fechaFin) eventos = eventos.filter((e) => e.Fecha && e.Fecha <= fechaFin);
  if (usuario) eventos = eventos.filter((e) => esVisibleParaUsuario(e, usuario));

  // Enriquecer cliente por SAC si falta
  const sacToCliente = new Map();
  const clientes = await getClientes(usuario || null);
  clientes.forEach((c) => {
    (c.expedientes || []).forEach((exp) => {
      if (exp.Numero_SAC) sacToCliente.set(exp.Numero_SAC, c.Nombre_Cliente || '');
    });
  });

  eventos = eventos.map((e) => ({
    ...e,
    Cliente: e.Cliente || sacToCliente.get(e.Numero_SAC) || '',
  }));

  return eventos.sort((a, b) => getFechaObj(a.Fecha) - getFechaObj(b.Fecha));
}

export async function agregarEvento(
  numeroSAC,
  cliente,
  tipo,
  titulo,
  descripcion,
  fecha,
  hora,
  horaFin,
  lugar,
  recordatorio,
  diasAntes,
  estado,
  creadoPor,
  compartidoCon,
) {
  const eventos = await getAgenda();
  const numericIds = eventos.map((e) => parseInt(e.ID, 10)).filter((n) => !Number.isNaN(n));
  const id = numericIds.length ? String(Math.max(...numericIds) + 1) : '1';

  let clienteFinal = cliente || '';
  if (!clienteFinal && numeroSAC) {
    const clientes = await getClientes(creadoPor || null);
    for (const c of clientes) {
      const match = (c.expedientes || []).find((exp) => exp.Numero_SAC === numeroSAC);
      if (match) {
        clienteFinal = c.Nombre_Cliente || '';
        break;
      }
    }
  }

  const fila = normalizarFilaAgenda([
    id,                    // A: ID
    numeroSAC || '',       // B: Numero_SAC
    clienteFinal || '',    // C: Cliente
    tipo || 'Otro',        // D: Tipo
    titulo || '',          // E: Titulo
    descripcion || '',     // F: Descripción
    fecha || '',           // G: Fecha
    hora || '',            // H: Hora
    horaFin || '',         // I: Hora_Fin
    lugar || '',           // J: Lugar
    recordatorio || 'SI',  // K: Recordatorio
    diasAntes || '1',      // L: Dias_Antes
    estado || 'Pendiente', // M: Estado
    creadoPor || '',       // N: Creado_Por
    compartidoCon || '',   // O: Compartido_Con
    'NO',                  // P: Notificacion_Enviada
    '',                    // Q: Google_Calendar_ID
  ]);

  return appendToSheet('Agenda', fila);
}

export async function agregarPlazo(numeroSAC, cliente, descripcion, fecha, creadoPor) {
  return agregarEvento(
    numeroSAC,
    cliente,
    'Plazo',
    descripcion,
    '',
    fecha,
    '',
    '',
    '',
    'SI',
    '1',
    'Pendiente',
    creadoPor,
    '',
  );
}

export async function getTareasPendientes(usuario = null) {
  const eventos = await getAgenda({ usuario, estado: 'Pendiente' });

  const clientesMap = new Map();
  const clientes = await getClientes(usuario || null);
  clientes.forEach((c) => {
    (c.expedientes || []).forEach((exp) => {
      if (exp.Numero_SAC) {
        clientesMap.set(exp.Numero_SAC, {
          id: c.ID_Cliente,
          nombre: c.Nombre_Cliente || '',
        });
      }
    });
  });

  return eventos.map((evento) => {
    const match = clientesMap.get(evento.Numero_SAC || '');
    return {
      ...evento,
      Cliente: evento.Cliente || match?.nombre || '',
      Cliente_ID: match?.id || null,
    };
  });
}

// ============================================================
// CLIENTES Y EXPEDIENTES
// ============================================================

export async function getClientes(usuario = null) {
  const rows = await readSheet('Clientes_y_Expedientes');
  if (rows.length < 2) return [];

  const headers = rows[0];

  const idxId = headers.indexOf('ID_Cliente');
  const idxNombre = headers.indexOf('Nombre_Cliente');
  const idxTelefono = headers.indexOf('Telefono');
  const idxDNI = headers.indexOf('DNI');
  const idxDomicilio = headers.indexOf('Domicilio');
  const idxSAC = headers.indexOf('Numero_SAC');
  const idxCaratula = headers.indexOf('Caratula');
  const idxFuero = headers.indexOf('Fuero');
  const idxJuzgado = headers.indexOf('Juzgado');
  const idxCreadoPor = headers.indexOf('Creado_Por');
  const idxCompartidos = headers.indexOf('Usuarios_Compartidos');
  const idxCarpetaDrive = headers.indexOf('ID_Carpeta_Drive');

  const clientesMap = new Map();

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const clienteId = row[idxId] || '';
    if (!clienteId) continue;

    if (!clientesMap.has(clienteId)) {
      clientesMap.set(clienteId, {
        ID_Cliente: clienteId,
        Nombre_Cliente: row[idxNombre] || '',
        Telefono: row[idxTelefono] || '',
        DNI: row[idxDNI] || '',
        Domicilio: row[idxDomicilio] || '',
        Creado_Por: idxCreadoPor !== -1 ? row[idxCreadoPor] || '' : '',
        Usuarios_Compartidos: idxCompartidos !== -1 ? row[idxCompartidos] || '' : '',
        ID_Carpeta_Drive: idxCarpetaDrive !== -1 ? row[idxCarpetaDrive] || '' : '',
        expedientes: [],
      });
    }

    const sac = row[idxSAC] || '';
    if (sac) {
      const cliente = clientesMap.get(clienteId);
      cliente.expedientes.push({
        Numero_SAC: sac,
        Caratula: row[idxCaratula] || '',
        Fuero: row[idxFuero] || '',
        Juzgado: idxJuzgado !== -1 ? row[idxJuzgado] || '' : '',
        ID_Carpeta_Drive: idxCarpetaDrive !== -1 ? row[idxCarpetaDrive] || '' : '',
        Creado_Por: idxCreadoPor !== -1 ? row[idxCreadoPor] || '' : '',
        Usuarios_Compartidos: idxCompartidos !== -1 ? row[idxCompartidos] || '' : '',
      });
    }
  }

  let resultado = Array.from(clientesMap.values());

  if (usuario) {
    const usuarioNorm = normalizeEmail(usuario);
    resultado = resultado.filter((cliente) => {
      const creadoPor = normalizeEmail(cliente.Creado_Por || '');
      const compartidos = parseCompartidos(cliente.Usuarios_Compartidos || '');
      // Un cliente es visible si: fue creado por el usuario actual, O está compartido con él
      // Si Creado_Por está vacío, no es visible para nadie (privacidad segura)
      const visibleCliente = (creadoPor === usuarioNorm) || compartidos.includes(usuarioNorm);
      const tieneExpedientesVisibles = (cliente.expedientes || []).some((exp) => {
        const expCreado = normalizeEmail(exp.Creado_Por || '');
        const expCompartidos = parseCompartidos(exp.Usuarios_Compartidos || '');
        return (expCreado === usuarioNorm || expCompartidos.includes(usuarioNorm)) || visibleCliente;
      });
      return visibleCliente || tieneExpedientesVisibles;
    });

    // Mantener sólo expedientes visibles
    resultado = resultado.map((cliente) => {
      const creadoPor = normalizeEmail(cliente.Creado_Por || '');
      const compartidos = parseCompartidos(cliente.Usuarios_Compartidos || '');
      const visibleCliente = (creadoPor === usuarioNorm) || compartidos.includes(usuarioNorm);

      const expedientes = (cliente.expedientes || []).filter((exp) => {
        const expCreado = normalizeEmail(exp.Creado_Por || '');
        const expCompartidos = parseCompartidos(exp.Usuarios_Compartidos || '');
        return (expCreado === usuarioNorm || expCompartidos.includes(usuarioNorm)) || visibleCliente;
      });

      return { ...cliente, expedientes };
    });
  }

  resultado = resultado.map((c) => ({ ...c, totalExpedientes: (c.expedientes || []).length }));
  return resultado;
}

export async function getExpedientesCliente(clienteId, usuario = null) {
  const clientes = await getClientes(usuario);
  const cliente = clientes.find((c) => c.ID_Cliente === clienteId);
  return cliente?.expedientes || [];
}

export async function getNextClienteId() {
  const rows = await readSheet('Clientes_y_Expedientes');
  if (rows.length < 2) return 1;

  const headers = rows[0];
  const idxId = headers.indexOf('ID_Cliente');
  if (idxId === -1) return 1;

  let maxId = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const id = parseInt(rows[i][idxId], 10);
    if (!Number.isNaN(id) && id > maxId) maxId = id;
  }
  return maxId + 1;
}

export async function verificarDNI(dni) {
  if (!dni) return false;
  const rows = await readSheet('Clientes_y_Expedientes');
  if (rows.length < 2) return false;

  const headers = rows[0];
  const idxDNI = headers.indexOf('DNI');
  if (idxDNI === -1) return false;

  for (let i = 1; i < rows.length; i += 1) {
    if ((rows[i][idxDNI] || '').trim() === String(dni).trim()) return true;
  }
  return false;
}

/**
 * FALTABA exportar esta función (la usan páginas y API)
 */
export async function buscarClientes(termino, usuario = null) {
  const clientes = await getClientes(usuario);
  if (!termino || !termino.trim()) return clientes;

  const q = termino.toLowerCase().trim();

  return clientes.filter((c) => {
    const base =
      (c.Nombre_Cliente || '').toLowerCase().includes(q) ||
      (c.Telefono || '').toLowerCase().includes(q) ||
      (c.DNI || '').toLowerCase().includes(q) ||
      (c.Domicilio || '').toLowerCase().includes(q) ||
      (c.ID_Cliente || '').toLowerCase().includes(q);

    if (base) return true;

    return (c.expedientes || []).some(
      (exp) =>
        (exp.Numero_SAC || '').toLowerCase().includes(q) ||
        (exp.Caratula || '').toLowerCase().includes(q) ||
        (exp.Fuero || '').toLowerCase().includes(q),
    );
  });
}

// ============================================================
// USUARIOS (FALTABA EXPORT)
// ============================================================

/**
 * FALTABA exportar esta función (la usan login.js y /api/usuarios)
 */
export async function verificarUsuario(email, pin) {
  const rows = await readSheet('Usuarios');
  if (rows.length < 2) return null;

  const headers = rows[0];
  const idxEmail = headers.indexOf('Email');
  const idxPin = headers.indexOf('PIN_Hash');
  const idxRol = headers.indexOf('Rol');
  const idxActivo = headers.indexOf('Activo');

  if (idxEmail === -1 || idxPin === -1) return null;

  const emailNorm = normalizeEmail(email || '');

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const rowEmail = normalizeEmail(row[idxEmail] || '');
    if (rowEmail !== emailNorm) continue;

    const activo = idxActivo !== -1 ? normalizeEmail(row[idxActivo] || 'si') : 'si';
    if (activo !== 'si') return null;

    const pinGuardado = (row[idxPin] || '').toString().trim();
    const pinIngresado = (pin || '').toString().trim();
    // Sheets puede guardar "0123" como número 123: se compara también como número
    const iguales = pinGuardado === pinIngresado
      || (/^\d+$/.test(pinGuardado) && /^\d+$/.test(pinIngresado) && Number(pinGuardado) === Number(pinIngresado));
    if (!iguales) return null;

    return {
      email: row[idxEmail] || '',
      rol: idxRol !== -1 ? row[idxRol] || 'usuario' : 'usuario',
      activo: idxActivo !== -1 ? row[idxActivo] || 'SI' : 'SI',
    };
  }

  return null;
}

// ============================================================
// PERFIL DE USUARIO / ABOGADO
// ============================================================

export async function getPerfilUsuario(email) {
  const rows = await readSheet('Usuarios');
  if (rows.length < 2) return null;

  const headers = rows[0];
  const idxEmail = headers.indexOf('Email');
  const idxNombre = headers.indexOf('Nombre_Completo');
  const idxDomicilio = headers.indexOf('Domicilio_Constituido');
  const idxMatricula = headers.indexOf('Matricula');

  if (idxEmail === -1) return null;

  const emailNorm = normalizeEmail(email || '');

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const rowEmail = normalizeEmail(row[idxEmail] || '');
    if (rowEmail !== emailNorm) continue;

    return {
      email: row[idxEmail] || '',
      nombre: idxNombre !== -1 ? row[idxNombre] || '' : '',
      domicilioConstituido: idxDomicilio !== -1 ? row[idxDomicilio] || '' : '',
      matricula: idxMatricula !== -1 ? row[idxMatricula] || '' : '',
    };
  }

  return null;
}

export async function getCredencialesSAC(email) {
  const r = await getCredencialesSACDetallado(email);
  return r.creds || null;
}

// Igual que getCredencialesSAC pero informa POR QUÉ no hay credenciales
// (hoja ilegible, columnas faltantes, email no encontrado, celdas vacías).
export async function getCredencialesSACDetallado(email) {
  const rows = await readSheet('Usuarios');
  if (rows.length < 2) {
    return { creds: null, motivo: 'No se pudo leer la hoja "Usuarios" de Google Sheets (error temporal de Google o permisos). Probá de nuevo en un minuto.' };
  }

  const headers = rows[0].map((h) => (h || '').toString().trim());
  const idxEmail = headers.indexOf('Email');
  const idxUsuarioSAC = headers.indexOf('USUARIO_SAC');
  const idxClaveSAC = headers.indexOf('CLAVE_SAC');

  if (idxEmail === -1 || idxUsuarioSAC === -1 || idxClaveSAC === -1) {
    return { creds: null, motivo: 'La hoja "Usuarios" no tiene las columnas Email, USUARIO_SAC y CLAVE_SAC con esos nombres exactos.' };
  }

  const emailNorm = normalizeEmail(email || '');

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (normalizeEmail(row[idxEmail] || '') !== emailNorm) continue;
    const usuarioSAC = (row[idxUsuarioSAC] || '').toString().trim();
    const claveSAC = (row[idxClaveSAC] || '').toString().trim();
    if (!usuarioSAC || !claveSAC) {
      return { creds: null, motivo: `Tu fila (${emailNorm}) está en la hoja "Usuarios" pero USUARIO_SAC o CLAVE_SAC está vacío.` };
    }
    return { creds: { usuarioSAC, claveSAC } };
  }

  return { creds: null, motivo: `No encontré el email "${emailNorm}" en la hoja "Usuarios".` };
}

function letraDeColumna(indice) {
  let n = indice + 1;
  let letras = '';
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

// Sesión del SAC pegada a mano (cookie .PROMETEO del navegador del usuario).
export async function getSesionSAC(email) {
  const rows = await readSheet('Usuarios');
  if (rows.length < 2) return '';
  const headers = rows[0].map((h) => (h || '').toString().trim());
  const idxEmail = headers.indexOf('Email');
  const idxSesion = headers.indexOf('SESION_SAC');
  if (idxEmail === -1 || idxSesion === -1) return '';
  const emailNorm = normalizeEmail(email || '');
  const fila = rows.slice(1).find((r) => normalizeEmail(r[idxEmail] || '') === emailNorm);
  return fila ? (fila[idxSesion] || '').toString().trim() : '';
}

// Guarda (o borra, con valor vacío) la sesión del SAC del usuario. Crea la
// columna SESION_SAC en la hoja Usuarios si todavía no existe.
export async function guardarSesionSAC(email, valor) {
  const token = await getAccessToken();
  if (!token) return { ok: false, error: 'No se pudo obtener el token de Google' };
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const rows = await readSheet('Usuarios');
  if (rows.length < 2) return { ok: false, error: 'No se pudo leer la hoja Usuarios' };

  const headers = rows[0].map((h) => (h || '').toString().trim());
  const idxEmail = headers.indexOf('Email');
  if (idxEmail === -1) return { ok: false, error: 'La hoja Usuarios no tiene la columna Email' };
  const emailNorm = normalizeEmail(email || '');
  const filaIdx = rows.findIndex((r, i) => i > 0 && normalizeEmail(r[idxEmail] || '') === emailNorm);
  if (filaIdx === -1) return { ok: false, error: `No encontré el email ${emailNorm} en la hoja Usuarios` };

  let idxSesion = headers.indexOf('SESION_SAC');
  if (idxSesion === -1) {
    idxSesion = headers.length;
    const rangoHeader = `Usuarios!${letraDeColumna(idxSesion)}1`;
    const escribirHeader = () =>
      fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${encodeURIComponent(rangoHeader)}?valueInputOption=RAW`, {
        method: 'PUT', headers: auth, body: JSON.stringify({ values: [['SESION_SAC']] }),
      });
    let crear = await escribirHeader();
    if (!crear.ok) {
      const metaRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}?fields=sheets.properties`, { headers: auth });
      const meta = metaRes.ok ? await metaRes.json() : null;
      const hoja = meta?.sheets?.find((h) => h.properties?.title === 'Usuarios');
      if (hoja) {
        await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}:batchUpdate`, {
          method: 'POST', headers: auth,
          body: JSON.stringify({ requests: [{ appendDimension: { sheetId: hoja.properties.sheetId, dimension: 'COLUMNS', length: 1 } }] }),
        });
        crear = await escribirHeader();
      }
    }
    if (!crear.ok) return { ok: false, error: 'No se pudo crear la columna SESION_SAC en la hoja Usuarios. Creala a mano en la primera celda vacía del encabezado.' };
  }

  const ok = await actualizarCeldas([{ rango: `Usuarios!${letraDeColumna(idxSesion)}${filaIdx + 1}`, valor: valor || '' }]);
  return ok ? { ok: true } : { ok: false, error: 'No se pudo guardar la sesión' };
}

export async function actualizarPerfilUsuario(email, nombre, domicilioConstituido, matricula) {
  try {
    const rows = await readSheet('Usuarios');
    if (rows.length < 1) return false;

    const headers = rows[0];
    
    // Buscar índices - LAS COLUMNAS YA EXISTEN
    const idxEmail = headers.indexOf('Email');
    const idxNombre = headers.indexOf('Nombre_Completo');
    const idxDomicilio = headers.indexOf('Domicilio_Constituido');
    const idxMatricula = headers.indexOf('Matricula');

    if (idxEmail === -1 || idxNombre === -1 || idxDomicilio === -1 || idxMatricula === -1) {
      console.error('Columnas faltantes en sheet Usuarios');
      return false;
    }

    // Buscar fila del usuario por email
    const emailNorm = normalizeEmail(email || '');
    if (!emailNorm) {
      console.error('Email vacío o inválido');
      return false;
    }
    
    let rowIndex = -1;

    for (let i = 1; i < rows.length; i += 1) {
      const rowEmail = normalizeEmail(rows[i][idxEmail] || '');
      if (rowEmail === emailNorm) {
        rowIndex = i;
        break;
      }
    }

    if (rowIndex === -1) {
      console.error('Usuario no encontrado:', emailNorm);
      return false;
    }

    // Asegurar que la fila tiene suficientes celdas
    while (rows[rowIndex].length < 7) {
      rows[rowIndex].push('');
    }

    // Guardar en las columnas existentes
    rows[rowIndex][idxNombre] = nombre || '';
    rows[rowIndex][idxDomicilio] = domicilioConstituido || '';
    rows[rowIndex][idxMatricula] = matricula || '';

    console.log('💾 Guardando:', { email, nombre, domicilioConstituido, matricula });
    
    // Escribir en Google Sheets usando la API
    const token = await getAccessToken();
    if (!token) {
      console.error('❌ No hay token');
      return false;
    }

    const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/'Usuarios'!A1?valueInputOption=USER_ENTERED`;
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: rows }),
    });

    if (!response.ok) {
      console.error('❌ Error escribiendo sheet:', response.status, await response.text());
      return false;
    }

    console.log('✅ Guardado correctamente');
    return true;
  } catch (error) {
    console.error('❌ Error en actualizarPerfilUsuario:', error.message);
    console.error('   Stack:', error.stack);
    return false;
  }
}
// ============================================================

export async function getActuaciones(numeroSAC) {
  const rows = await readSheet('Actuaciones');
  if (rows.length < 2) return [];

  const headers = rows[0];
  const sacIndex = headers.indexOf('Numero_SAC');
  if (sacIndex === -1) return [];

  return rows
    .slice(1)
    .map((row) => rowToObject(headers, row))
    .filter((obj) => obj.Numero_SAC === numeroSAC)
    .sort((a, b) => getFechaObj(b.Fecha) - getFechaObj(a.Fecha));
}

export async function agregarActuacion(
  numeroSAC,
  fecha,
  tipo,
  origen,
  contenido,
  presentado = false,
  enviado = false,
  tienePDF = false,
  idPDFDrive = '',
  esBorrador = true,
  creadoPor = '',
  compartidoCon = '',
) {
  const actuaciones = await getActuaciones(numeroSAC);
  const ids = actuaciones.map((a) => parseInt(a.ID, 10)).filter((n) => !Number.isNaN(n));
  const id = ids.length ? String(Math.max(...ids) + 1) : '1';

  const fila = [
    id,
    numeroSAC || '',
    fecha || '',
    tipo || '',
    origen || '',
    contenido || '',
    presentado ? 'SI' : 'NO',
    enviado ? 'SI' : 'NO',
    tienePDF ? 'SI' : 'NO',
    idPDFDrive || '',
    esBorrador ? 'SI' : 'NO',
    creadoPor || '',
    compartidoCon || '',
  ];

  return appendToSheet('Actuaciones', fila);
}

// ============================================================
// FINANZAS / HONORARIOS
// ============================================================

export async function getFinanzas(numeroSAC, categoria, estado, fechaInicio, fechaFin, usuario = null) {
  const rows = await readSheet('Finanzas');
  if (rows.length < 2) return [];

  const headers = rows[0];
  const idxSAC = headers.indexOf('Numero_SAC');

  const clientesCache = new Map();
  const clienteIdCache = new Map();
  const clientes = await getClientes(usuario); // Filtrar clientes por usuario si se proporciona
  clientes.forEach((c) => {
    (c.expedientes || []).forEach((exp) => {
      if (exp.Numero_SAC) {
        clientesCache.set(exp.Numero_SAC, c.Nombre_Cliente || '');
        clienteIdCache.set(exp.Numero_SAC, c.ID_Cliente || '');
      }
    });
  });

  // Si se proporciona usuario, solo mostrar finanzas de expedientes que puede ver
  const sacPermitidos = usuario ? new Set(Array.from(clientesCache.keys())) : null;

  let items = rows.slice(1).map((row) => {
    const obj = rowToObject(headers, row);
    obj.Cliente = clientesCache.get(obj.Numero_SAC || '') || '';
    obj.Nombre_Cliente = obj.Cliente;
    obj.Cliente_ID = clienteIdCache.get(obj.Numero_SAC || '') || '';
    return obj;
  });

  // Filtrar por acceso del usuario
  if (sacPermitidos) {
    items = items.filter((f) => sacPermitidos.has(f.Numero_SAC || ''));
  }

  if (numeroSAC) items = items.filter((f) => f.Numero_SAC === numeroSAC);
  if (categoria && categoria !== 'Todos') items = items.filter((f) => f.Categoria === categoria);
  if (estado && estado !== 'Todos') items = items.filter((f) => f.Estado === estado);
  if (fechaInicio) items = items.filter((f) => f.Fecha && f.Fecha >= fechaInicio);
  if (fechaFin) items = items.filter((f) => f.Fecha && f.Fecha <= fechaFin);

  return items.sort((a, b) => getFechaObj(b.Fecha) - getFechaObj(a.Fecha));
}

export async function getResumenFinanzas(categoria, fechaInicio, fechaFin, usuario = null, estado = null, cliente = null) {
  // Obtener finanzas con todos los filtros aplicados
  let finanzas = await getFinanzas(null, categoria, estado, fechaInicio, fechaFin, usuario);

  // Filtrar por cliente si se proporciona
  if (cliente && cliente.trim() !== '') {
    const q = cliente.toLowerCase().trim();
    finanzas = finanzas.filter((f) =>
      (f.Cliente || f.Nombre_Cliente || '').toLowerCase().includes(q),
    );
  }

  let totalAcordado = 0;  // Suma de Monto_Total acordado
  let totalPagado = 0;    // Suma de Monto_Pagado recibido
  
  finanzas.forEach((f) => {
    const acordado = parseFloat(f.Monto_Total) || 0;
    const pagado = parseFloat(f.Monto_Pagado) || 0;
    
    totalAcordado += acordado;
    totalPagado += pagado;
  });

  const totalPendiente = totalAcordado - totalPagado; // Lo que falta cobrar

  return { totalAcordado, totalPagado, totalPendiente };
}

/**
 * Actualiza el juzgado de los expedientes con el nombre que informa el SAC.
 * `mapa`: Map numeroSAC -> dependencia del SAC. Solo escribe donde cambió.
 * Devuelve la cantidad de expedientes actualizados.
 */
export async function actualizarJuzgadosDesdeSAC(mapa) {
  if (!mapa || mapa.size === 0) return 0;
  const rows = await readSheet('Clientes_y_Expedientes');
  if (rows.length < 2) return 0;
  const headers = rows[0];
  const idxSAC = headers.indexOf('Numero_SAC');
  const idxJuz = headers.indexOf('Juzgado');
  if (idxSAC === -1 || idxJuz === -1) return 0;
  const limpiar = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const updates = [];
  rows.forEach((r, i) => {
    if (i === 0) return;
    const numero = limpiar(r[idxSAC]);
    const nuevo = limpiar(mapa.get(numero));
    if (!numero || !nuevo || limpiar(r[idxJuz]) === nuevo) return;
    updates.push({ rango: `Clientes_y_Expedientes!${letraDeColumna(idxJuz)}${i + 1}`, valor: nuevo });
  });
  if (updates.length === 0) return 0;
  return (await actualizarCeldas(updates)) ? updates.length : 0;
}

/**
 * Modifica un movimiento de Finanzas (por su ID). Solo cambia los campos que
 * vienen en `campos` (nombres de columna de la hoja).
 */
export async function actualizarFinanza(id, campos) {
  const rows = await readSheet('Finanzas');
  if (rows.length < 2) return { ok: false, error: 'No se pudo leer la hoja Finanzas' };
  const headers = rows[0];
  const idxId = headers.indexOf('ID');
  const filaIdx = rows.findIndex((r, i) => i > 0 && String(r[idxId] ?? '').trim() === String(id).trim());
  if (filaIdx === -1) return { ok: false, error: 'No encontré ese movimiento' };

  const PERMITIDOS = ['Tipo', 'Fecha', 'Fecha_Vencimiento', 'Concepto', 'Monto_Total', 'Monto_Pagado', 'Estado', 'Categoria'];
  const updates = [];
  for (const [col, valor] of Object.entries(campos || {})) {
    if (!PERMITIDOS.includes(col)) continue;
    const idx = headers.indexOf(col);
    if (idx === -1) continue;
    updates.push({ rango: `Finanzas!${letraDeColumna(idx)}${filaIdx + 1}`, valor: valor ?? '' });
  }
  const ok = await actualizarCeldas(updates, 'USER_ENTERED');
  return ok ? { ok: true, numeroSAC: rows[filaIdx][headers.indexOf('Numero_SAC')] } : { ok: false, error: 'No se pudo guardar en Google Sheets' };
}

export async function agregarFinanza(
  numeroSAC,
  tipo,
  referencia,
  fecha,
  fechaVencimiento,
  concepto,
  montoTotal,
  montoPagado,
  estado,
  categoria,
) {
  const rows = await readSheet('Finanzas');
  const headers = rows[0] || [];
  const idxId = headers.indexOf('ID');

  let nextId = '1';
  if (idxId !== -1 && rows.length > 1) {
    const ids = rows.slice(1).map((r) => parseInt(r[idxId], 10)).filter((n) => !Number.isNaN(n));
    nextId = ids.length ? String(Math.max(...ids) + 1) : '1';
  }

  const fila = [
    nextId,
    numeroSAC || '',
    tipo || '',
    referencia || '',
    fecha || '',
    fechaVencimiento || '',
    concepto || '',
    montoTotal || '',
    montoPagado || '',
    estado || 'Pendiente',
    categoria || '',
  ];

  return appendToSheet('Finanzas', fila);
}

// ============================================================
// BIBLIOTECA LEGAL
// ============================================================

export async function getModelos() {
  const rows = await readSheet('Modelos_Escritos');
  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows.slice(1).map((row) => rowToObject(headers, row));
}

export async function agregarModelo(nombre, fuero, contenido) {
  const modelos = await getModelos();
  const ids = modelos.map((m) => parseInt(m.ID, 10)).filter((n) => !Number.isNaN(n));
  const nextId = ids.length ? String(Math.max(...ids) + 1) : '1';
  return appendToSheet('Modelos_Escritos', [nextId, nombre || '', fuero || '', contenido || '']);
}

export async function getJurisprudencia(tema = null, subtema = null, q = null) {
  const rows = await readSheet('Jurisprudencia');
  if (rows.length < 2) return [];
  const headers = rows[0];

  let items = rows.slice(1).map((row) => rowToObject(headers, row));

  if (tema) items = items.filter((i) => (i.Tema || '').toLowerCase().includes(tema.toLowerCase()));
  if (subtema) items = items.filter((i) => (i.Subtema || '').toLowerCase().includes(subtema.toLowerCase()));

  if (q && q.trim()) {
    const term = q.toLowerCase().trim();
    items = items.filter((i) =>
      (i.Tema || '').toLowerCase().includes(term) ||
      (i.Subtema || '').toLowerCase().includes(term) ||
      (i.Juzgado || '').toLowerCase().includes(term) ||
      (i.Cita || '').toLowerCase().includes(term),
    );
  }

  return items.sort((a, b) => getFechaObj(b.Fecha_Agregado) - getFechaObj(a.Fecha_Agregado));
}

export async function agregarJurisprudencia(tema, subtema, juzgado, cita) {
  const items = await getJurisprudencia();
  const ids = items.map((i) => parseInt(i.ID, 10)).filter((n) => !Number.isNaN(n));
  const nextId = ids.length ? String(Math.max(...ids) + 1) : '1';
  const fecha = getFechaHoyISO();
  return appendToSheet('Jurisprudencia', [nextId, tema || '', subtema || '', juzgado || '', cita || '', fecha]);
}

export async function getLeyes() {
  const rows = await readSheet('Leyes');
  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows
    .slice(1)
    .map((row) => rowToObject(headers, row))
    .sort((a, b) => getFechaObj(b.Fecha_Agregado) - getFechaObj(a.Fecha_Agregado));
}

export async function agregarLey(numero, jurisdiccion, texto) {
  const leyes = await getLeyes();
  const ids = leyes.map((l) => parseInt(l.ID, 10)).filter((n) => !Number.isNaN(n));
  const nextId = ids.length ? String(Math.max(...ids) + 1) : '1';
  const fecha = getFechaHoyISO();

  let textoFinal = texto || '';
  if (textoFinal.length > 40000) {
    textoFinal = `${textoFinal.substring(0, 40000)}\n... [texto truncado por límite de Google Sheets]`;
  }

  return appendToSheet('Leyes', [nextId, numero || '', jurisdiccion || '', textoFinal, fecha]);
}

// ============================================================
// CONSULTAS DE CLIENTES
// ============================================================

export async function getConsultas(numeroSAC, clienteId) {
  const rows = await readSheet('Historia_Consultas');
  if (rows.length < 2) return [];

  const headers = rows[0];

  let items = rows.slice(1).map((row) => rowToObject(headers, row));

  if (numeroSAC) items = items.filter((c) => c.Numero_SAC === numeroSAC);
  if (clienteId) items = items.filter((c) => c.ID_Cliente === clienteId);

  return items.sort((a, b) => getFechaObj(b.Fecha) - getFechaObj(a.Fecha));
}

export async function agregarConsulta(numeroSAC, fecha, abogado, notas, clienteId = '') {
  const items = await getConsultas();
  const ids = items.map((i) => parseInt(i.ID, 10)).filter((n) => !Number.isNaN(n));
  const nextId = ids.length ? String(Math.max(...ids) + 1) : '1';

  const fila = [
    nextId,
    numeroSAC || '',
    fecha || getFechaHoyISO(),
    abogado || '',
    notas || '',
    clienteId || '', // Nuevo: guardar ID_Cliente
  ];

  return appendToSheet('Historia_Consultas', fila);
}

// ============================================================
// GOOGLE DRIVE - CARPETAS / ARCHIVOS
// ============================================================

/**
 * Crea una carpeta en Google Drive para un expediente usando Drive REST API
 */
export async function crearCarpetaExpediente(numeroSAC, caratula) {
  try {
    const token = await getAccessToken();
    if (!token) return null;

    const folderName = `SAC ${numeroSAC} - ${caratula}`.substring(0, 100);

    const response = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [ROOT_FOLDER_ID],
      }),
    });

    if (!response.ok) {
      console.error('❌ Error al crear carpeta en Drive:', response.status, await response.text());
      return null;
    }

    const data = await response.json();
    return data.id || null;
  } catch (error) {
    console.error('❌ Error al crear carpeta en Drive:', error.message);
    return null;
  }
}

export async function listarArchivosExpediente(folderId) {
  try {
    const token = await getAccessToken();
    if (!token) return [];

    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,createdTime)&orderBy=createdTime`;

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      console.error('❌ listarArchivosExpediente:', response.status, await response.text());
      return [];
    }

    const data = await response.json();
    return data.files || [];
  } catch (error) {
    console.error('❌ listarArchivosExpediente:', error.message);
    return [];
  }
}

export async function guardarCorreccionIA(numeroSAC, tipo, promptOriginal, textoGenerado, textoCorregido, usuario) {
  const rows = await readSheet('Correcciones_IA');
  const headers = rows[0] || [];
  const idxId = headers.indexOf('ID');

  let nextId = '1';
  if (idxId !== -1 && rows.length > 1) {
    const ids = rows.slice(1).map((r) => parseInt(r[idxId], 10)).filter((n) => !Number.isNaN(n));
    nextId = ids.length ? String(Math.max(...ids) + 1) : '1';
  }

  const fila = [
    nextId,
    numeroSAC || '',
    tipo || '',
    promptOriginal || '',
    textoGenerado || '',
    textoCorregido || '',
    getFechaHoyISO(),
    usuario || '',
  ];

  return appendToSheet('Correcciones_IA', fila);
}

// ============================================================
// EXPORT COMPAT API ROUTES
// ============================================================

export { getAccessToken as getAccessTokenForApi, SHEETS_ID };

// Inicializar columnas en sheet Usuarios si no existen
export async function inicializarColumnasUsuarios() {
  try {
    const rows = await readSheet('Usuarios');
    if (rows.length < 1) return false;

    const headers = rows[0];
    const columnasRequeridas = [
      'Nombre_Completo',
      'Domicilio_Constituido',
      'Matricula'
    ];

    let actualizarSheet = false;

    for (const columna of columnasRequeridas) {
      if (headers.indexOf(columna) === -1) {
        headers.push(columna);
        actualizarSheet = true;
        // Llenar columna nueva con vacíos
        for (let i = 1; i < rows.length; i += 1) {
          while (rows[i].length <= headers.length - 1) {
            rows[i].push('');
          }
        }
      }
    }

    if (actualizarSheet) {
      return await writeSheet('Usuarios', rows);
    }

    return true;
  } catch (error) {
    console.error('Error al inicializar columnas Usuarios:', error);
    return false;
  }
}
