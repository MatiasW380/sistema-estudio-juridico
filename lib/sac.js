// lib/sac.js
// Funciones compartidas para hablar con la Extranet / SAC del Poder
// Judicial de Córdoba. Ver notas de captcha en pages/api/sac/auth.js.

import * as cheerio from 'cheerio';
import { getCredencialesSACDetallado, getSesionSAC } from './googleSheets';

/**
 * Convierte lo que el usuario pegó (solo el valor de la cookie .PROMETEO, o
 * el encabezado Cookie completo) en un objeto de cookies.
 */
export function parsearSesionPegada(texto) {
  let t = String(texto || '').trim().replace(/^cookie:\s*/i, '').replace(/^['"]|['"]$/g, '');
  if (!t) return null;
  if (!t.includes('=')) return { '.PROMETEO': t };
  const jar = {};
  for (const par of t.split(';')) {
    const idx = par.indexOf('=');
    if (idx === -1) continue;
    const nombre = par.slice(0, idx).trim();
    if (nombre) jar[nombre] = par.slice(idx + 1).trim();
  }
  return Object.keys(jar).some((k) => k.toUpperCase() === '.PROMETEO') ? jar : null;
}

/**
 * Cookies para hablar con el SAC usando la sesión pegada: las cookies base que
 * entrega la página de ingreso (sesión de ASP.NET, balanceador, etc.) más la
 * .PROMETEO del usuario.
 */
export async function armarCookieJarDeSesion(pegada) {
  let base = {};
  try { base = extraerCookies(await fetch(EXTRANET_URL, { headers: HEADERS_COMUNES })); } catch { /* sin cookies base */ }
  return { ...base, ...pegada };
}

/**
 * Abre la sesión del SAC. Si el usuario pegó la sesión de su navegador
 * (que ya pasó el captcha), se usa esa; si no, o si venció, se intenta el
 * login normal con usuario y contraseña.
 */
export async function iniciarSesionSAC(body, usuario, contraseña) {
  let sesion = body?.cookieSesion || '';
  if (!sesion && body?.email) {
    try { sesion = await getSesionSAC(body.email); } catch { sesion = ''; }
  }
  const pegada = parsearSesionPegada(sesion);
  let sesionVencida = false;
  if (pegada) {
    const cookieJar = await armarCookieJarDeSesion(pegada);
    const { diagnostico } = await obtenerExpedientesConNovedades(cookieJar, 1);
    if (diagnostico.esJSON) {
      return { exito: true, cookieJar, diagnostico: { usandoSesionPegada: true } };
    }
    sesionVencida = true;
  }
  const login = await loginSAC(usuario, contraseña);
  if (sesionVencida) login.diagnostico = { ...login.diagnostico, sesionPegadaVencida: true };
  return login;
}

/**
 * Resuelve usuario/contraseña del SAC a partir del body de la request:
 * - si vienen usuario+contraseña directos, los usa tal cual.
 * - si viene email (y no usuario/contraseña), busca las credenciales
 *   guardadas del usuario logueado en la hoja Usuarios (USUARIO_SAC /
 *   CLAVE_SAC).
 * Devuelve { usuario, contraseña } o { error } si no pudo resolverlas.
 */
export async function resolverCredencialesSAC(body) {
  const { usuario, contraseña, email } = body || {};
  if (usuario && contraseña) {
    return { usuario, contraseña };
  }
  if (email) {
    const { creds, motivo } = await getCredencialesSACDetallado(email);
    if (!creds) {
      return { error: `No pude obtener tus credenciales del SAC: ${motivo}` };
    }
    return { usuario: creds.usuarioSAC, contraseña: creds.claveSAC };
  }
  return { error: 'Usuario y contraseña (o email) requeridos' };
}

const EXTRANET_URL = 'https://www.justiciacordoba.gob.ar/JusticiaCordoba/extranet.aspx';

const HEADERS_COMUNES = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  'Accept-Language': 'es-ES,es;q=0.9',
};

function extraerCookies(response) {
  let raw = [];
  if (typeof response.headers.getSetCookie === 'function') {
    raw = response.headers.getSetCookie();
  } else {
    for (const [k, v] of response.headers.entries()) {
      if (k.toLowerCase() === 'set-cookie') raw.push(v);
    }
  }
  const cookies = {};
  for (const linea of raw) {
    const parNombreValor = linea.split(';')[0];
    const idx = parNombreValor.indexOf('=');
    if (idx === -1) continue;
    const nombre = parNombreValor.slice(0, idx).trim();
    const valor = parNombreValor.slice(idx + 1).trim();
    if (nombre) cookies[nombre] = valor;
  }
  return cookies;
}

function armarCookieHeader(cookieJar) {
  return Object.entries(cookieJar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

/**
 * Intenta loguearse en el SAC. Devuelve { exito, cookieJar, diagnostico }.
 * Ver la nota sobre el captcha en pages/api/sac/auth.js: no lo enviamos
 * porque un servidor no puede resolverlo; en la práctica el SAC lo dejó
 * pasar en las pruebas realizadas.
 */
export async function loginSAC(usuario, contraseña) {
  const resGet = await fetch(EXTRANET_URL, { headers: HEADERS_COMUNES });
  const htmlGet = await resGet.text();
  let cookieJar = extraerCookies(resGet);

  const $ = cheerio.load(htmlGet);
  const viewState = $('input[name="__VIEWSTATE"]').val() || '';
  const viewStateGenerator = $('input[name="__VIEWSTATEGENERATOR"]').val() || '';
  const eventValidation = $('input[name="__EVENTVALIDATION"]').val() || '';

  if (!viewState) {
    return {
      exito: false,
      cookieJar,
      diagnostico: { etapa: 'obtener_formulario', error: 'No se pudo leer el formulario de login.' },
    };
  }

  const formData = new URLSearchParams();
  formData.append('__VIEWSTATE', viewState);
  formData.append('__VIEWSTATEGENERATOR', viewStateGenerator);
  formData.append('__EVENTVALIDATION', eventValidation);
  formData.append('Login$txtUserName', usuario);
  formData.append('Login$txtUserPassword', '');
  formData.append('Login$txtUserContrasenia', contraseña);
  formData.append('Login$cmdLogin', 'Ingresar');
  formData.append('PrometeoToken', '');
  formData.append('txtUsuarioCodificado', '');
  formData.append('txtPssCodificado', '');

  const resPost = await fetch(EXTRANET_URL, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      ...HEADERS_COMUNES,
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://www.justiciacordoba.gob.ar',
      Referer: EXTRANET_URL,
      Cookie: armarCookieHeader(cookieJar),
    },
    body: formData.toString(),
  });

  const cookiesPost = extraerCookies(resPost);
  cookieJar = { ...cookieJar, ...cookiesPost };
  const tienePrometeo = Object.keys(cookieJar).some((c) => c.toUpperCase() === '.PROMETEO');

  const diagnostico = { statusLogin: resPost.status, tienePrometeo };
  if (!tienePrometeo) {
    // Para distinguir "contraseña incorrecta" de "pidió captcha": se mira el
    // texto de la página que devolvió el SAC.
    try {
      const htmlPost = await resPost.text();
      const $p = cheerio.load(htmlPost);
      const visible = $p('body').text().replace(/\s+/g, ' ').trim();
      const traeFormulario = /Login\$txtUserName/.test(htmlPost);
      // Solo es "captcha" si el SAC devolvió una página de desafío en lugar
      // del formulario de login (que puede mencionar Turnstile igualmente).
      diagnostico.traeFormularioLogin = traeFormulario;
      diagnostico.pidioCaptcha =
        !traeFormulario && (resPost.status === 403 || resPost.status === 429 || resPost.status === 503 || /just a moment|cf-chl|challenge-platform/i.test(htmlPost));
      diagnostico.mensajeSAC = (
        $p('[id*="rror"], [id*="ensaje"], [id*="lblMsg"], .error, .text-danger, span[style*="red"]')
          .map((_, el) => $p(el).text().trim())
          .get()
          .filter(Boolean)
          .join(' | ') || visible
      ).slice(0, 300);
    } catch {
      // sin detalle adicional
    }
  }

  return { exito: tienePrometeo, cookieJar, diagnostico };
}

/**
 * Lista de expedientes con movimientos recientes (MarcoPoloNet).
 */
export async function obtenerExpedientesConNovedades(cookieJar, pageSize = 50) {
  await fetch('https://www.justiciacordoba.gob.ar/marcopolonet/misnovedades', {
    headers: { ...HEADERS_COMUNES, Cookie: armarCookieHeader(cookieJar) },
  });

  const resExp = await fetch('https://www.justiciacordoba.gob.ar/marcopolonet/api/Novedades/ObtenerExpedientes', {
    method: 'POST',
    headers: {
      ...HEADERS_COMUNES,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://www.justiciacordoba.gob.ar',
      Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misnovedades',
      Cookie: armarCookieHeader(cookieJar),
    },
    body: JSON.stringify({ pageIndex: null, pageSize }),
  });

  const texto = await resExp.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    // no era JSON
  }

  const expedientes = json?.expedienteNovedades || [];
  return { expedientes, diagnostico: { status: resExp.status, esJSON: !!json } };
}

/**
 * Lista de cédulas de notificación recibidas (independiente de un
 * expediente puntual). Formato de respuesta todavía no confirmado.
 */
export async function obtenerCedulas(cookieJar, pageSize = 50) {
  const resCed = await fetch('https://www.justiciacordoba.gob.ar/marcopolonet/api/Novedades/ObtenerCedulas', {
    method: 'POST',
    headers: {
      ...HEADERS_COMUNES,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://www.justiciacordoba.gob.ar',
      Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misnovedades',
      Cookie: armarCookieHeader(cookieJar),
    },
    body: JSON.stringify({ pageIndex: 0, pageSize, sortColumn: 'Fecha', sortDirection: 'desc' }),
  });

  const texto = await resCed.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    // no era JSON
  }

  const cedulas = json?.cedulasNovedades || [];

  return {
    cedulas,
    diagnostico: {
      status: resCed.status,
      esJSON: !!json,
      camposDetectados: json && typeof json === 'object' ? Object.keys(json) : null,
      muestraCruda: texto.slice(0, 2000),
    },
  };
}

/**
 * "Mis expedientes" de una localidad (p. ej. "01001"), página por página.
 * El SAC devuelve { expedientes: [...] } en páginas; se piden desde
 * `desdePagina` hasta que no haya más o se acabe el tiempo (`hastaMs`, un
 * Date.now() límite). Devuelve los expedientes y la próxima página a pedir
 * (null si ya se trajeron todos).
 */
export async function listarMisExpedientes(cookieJar, codigoLocalidad, { desdePagina = 0, pageSize = 50, hastaMs = Date.now() + 30000 } = {}) {
  const todos = [];
  const vistos = new Set();
  let pagina = desdePagina;
  let tamañoPrimera = null;
  while (Date.now() < hastaMs) {
    const res = await fetch('https://www.justiciacordoba.gob.ar/marcopolonet/api/Expedientes/ObtenerExpedientes', {
      method: 'POST',
      headers: {
        ...HEADERS_COMUNES,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.justiciacordoba.gob.ar',
        Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misexpedientes/listaExpedientes',
        Cookie: armarCookieHeader(cookieJar),
      },
      body: JSON.stringify({
        caratula: null, codigoLocalidad: String(codigoLocalidad), fechaDesde: null, fechaHasta: null,
        idDependencia: null, numeroExpediente: null, idGrupo: null, pageIndex: pagina, pageSize,
      }),
    });
    const texto = await res.text();
    let json = null;
    try { json = JSON.parse(texto); } catch { /* no era JSON */ }
    if (!json) {
      return { expedientes: todos, siguientePagina: pagina, error: `El SAC no devolvió datos (status ${res.status})` };
    }
    const lista = Array.isArray(json.expedientes) ? json.expedientes : [];
    const nuevos = lista.filter((e) => e && !vistos.has(e.idExpediente || e.numeroExpediente));
    nuevos.forEach((e) => { vistos.add(e.idExpediente || e.numeroExpediente); todos.push(e); });
    if (tamañoPrimera === null) tamañoPrimera = lista.length;
    // Fin: página vacía, más corta que la primera, o que repite lo ya visto
    if (lista.length === 0 || nuevos.length === 0 || lista.length < tamañoPrimera) {
      return { expedientes: todos, siguientePagina: null };
    }
    pagina += 1;
  }
  return { expedientes: todos, siguientePagina: pagina };
}

/**
 * Busca un expediente por su número en "Mis expedientes" (MarcoPoloNet).
 * La forma exacta de la respuesta no está confirmada: se busca el primer
 * objeto con idExpediente cuyo número coincida, y si no aparece se devuelve
 * un diagnóstico (campos y muestra) para poder ajustarlo.
 */
export async function buscarExpedientePorNumero(cookieJar, numeroExpediente) {
  const res = await fetch('https://www.justiciacordoba.gob.ar/marcopolonet/api/Expedientes/ObtenerExpedientes', {
    method: 'POST',
    headers: {
      ...HEADERS_COMUNES,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://www.justiciacordoba.gob.ar',
      Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misexpedientes/listaExpedientes',
      Cookie: armarCookieHeader(cookieJar),
    },
    body: JSON.stringify({
      caratula: null, codigoLocalidad: null, fechaDesde: null, fechaHasta: null,
      idDependencia: null, numeroExpediente: String(numeroExpediente), idGrupo: null,
      pageIndex: 0, pageSize: 10,
    }),
  });
  const texto = await res.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* no era JSON */ }

  const candidatos = [];
  const recorrer = (nodo, prof = 0) => {
    if (!nodo || prof > 4) return;
    if (Array.isArray(nodo)) { nodo.forEach((n) => recorrer(n, prof + 1)); return; }
    if (typeof nodo === 'object') {
      if (nodo.idExpediente) candidatos.push(nodo);
      Object.values(nodo).forEach((v) => recorrer(v, prof + 1));
    }
  };
  recorrer(json);

  const buscado = String(numeroExpediente).trim();
  const exacto = candidatos.find((c) => String(c.numeroExpediente ?? c.numero ?? '').trim() === buscado);
  const unico = !exacto && candidatos.length === 1 ? candidatos[0] : null;
  return {
    expediente: exacto || unico || null,
    diagnostico: {
      status: res.status,
      esJSON: !!json,
      campos: json && typeof json === 'object' ? Object.keys(json) : null,
      muestra: texto.slice(0, 800),
    },
  };
}

/**
 * Operaciones (movimientos) de un expediente puntual, dado su idExpediente
 * interno (el que viene en cada item de obtenerExpedientesConNovedades).
 */
export async function obtenerOperaciones(cookieJar, idExpediente) {
  const resOps = await fetch('https://www.justiciacordoba.gob.ar/marcopolonet/api/Radiografia/ObtenerOperaciones', {
    method: 'POST',
    headers: {
      ...HEADERS_COMUNES,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://www.justiciacordoba.gob.ar',
      Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misexpedientes/radiografia',
      Cookie: armarCookieHeader(cookieJar),
    },
    body: JSON.stringify({ idExpediente, includeEspeciales: false }),
  });

  const texto = await resOps.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    // no era JSON
  }

  const operaciones = json?.operaciones || [];
  return { operaciones, diagnostico: { status: resOps.status, esJSON: !!json } };
}

/**
 * Texto completo de una operación puntual (lo que se ve al hacer clic en
 * un movimiento dentro de la radiografía del expediente en el SAC).
 */
export async function obtenerTextoOperacion(cookieJar, idOperacion) {
  const resTexto = await fetch(
    'https://www.justiciacordoba.gob.ar/marcopolonet/api/Radiografia/ObtenerTextoOperacion',
    {
      method: 'POST',
      headers: {
        ...HEADERS_COMUNES,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.justiciacordoba.gob.ar',
        Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misexpedientes/radiografia',
        Cookie: armarCookieHeader(cookieJar),
      },
      body: JSON.stringify({ idOperacion }),
    },
  );

  const texto = await resTexto.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    // puede venir como texto plano directamente
  }

  const contenido = extraerTextoDeRespuesta(json, texto);

  return {
    contenido,
    diagnostico: {
      status: resTexto.status,
      esJSON: !!json,
      camposDetectados: json && typeof json === 'object' ? Object.keys(json) : null,
      muestraCruda: texto.slice(0, 1500),
    },
  };
}

/**
 * Texto de un ESCRITO (presentación de parte), distinto de una operación
 * del juzgado. El SAC usa este endpoint cuando la operación tiene
 * esEscrito=true; el idEscrito parece coincidir con el idOperacion.
 */
export async function obtenerTextoEscrito(cookieJar, idEscrito) {
  const resTexto = await fetch(
    'https://www.justiciacordoba.gob.ar/marcopolonet/api/Radiografia/ObtenerTextoEscrito',
    {
      method: 'POST',
      headers: {
        ...HEADERS_COMUNES,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.justiciacordoba.gob.ar',
        Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misexpedientes/radiografia',
        Cookie: armarCookieHeader(cookieJar),
      },
      body: JSON.stringify({ idEscrito }),
    },
  );

  const texto = await resTexto.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    // puede venir como texto plano directamente
  }

  const contenido = extraerTextoDeRespuesta(json, texto);

  return {
    contenido,
    diagnostico: {
      status: resTexto.status,
      esJSON: !!json,
      camposDetectados: json && typeof json === 'object' ? Object.keys(json) : null,
      muestraCruda: texto.slice(0, 1500),
    },
  };
}

// Formato real confirmado: { textoOperacion: { texto: "<html>..." } }.
// Queda este extractor tolerante por si el SAC cambia de forma con el
// tiempo o según el tipo de operación.
function extraerTextoDeRespuesta(json, textoPlano) {
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const anidado = json.textoOperacion ?? json.TextoOperacion;
    if (anidado && typeof anidado === 'object') {
      const t = anidado.texto ?? anidado.Texto;
      if (typeof t === 'string') return t;
    }
    const candidato =
      json.texto ?? json.Texto ?? json.textoEscrito ?? json.contenido ?? json.html ?? json.Html;
    if (typeof candidato === 'string') return candidato;
  } else if (typeof json === 'string') {
    return json;
  }
  return '';
}

/**
 * Trae el texto de una operación sea cual sea su tipo: si es un escrito
 * (esEscrito=true) usa ObtenerTextoEscrito, si no, ObtenerTextoOperacion.
 */
export async function obtenerTextoDeOperacion(cookieJar, op) {
  if (op.esEscrito) {
    return obtenerTextoEscrito(cookieJar, op.idOperacion);
  }
  return obtenerTextoOperacion(cookieJar, op.idOperacion);
}

/**
 * Datos extra de una operación: a quién y cuándo se notificó, entre otra
 * información adicional que el SAC no manda en la lista general.
 * Formato de respuesta todavía no confirmado — se devuelve diagnóstico
 * crudo para poder mapearlo con un caso real.
 */
export async function obtenerMasDatosOperacion(cookieJar, idExpediente, idOperacion, esEscrito) {
  const resDatos = await fetch(
    'https://www.justiciacordoba.gob.ar/marcopolonet/api/Radiografia/obtenerMasDatosOperacion',
    {
      method: 'POST',
      headers: {
        ...HEADERS_COMUNES,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://www.justiciacordoba.gob.ar',
        Referer: 'https://www.justiciacordoba.gob.ar/MarcoPoloNet/misexpedientes/radiografia',
        Cookie: armarCookieHeader(cookieJar),
      },
      body: JSON.stringify({ idExpediente, idOperacion, esEscrito: !!esEscrito }),
    },
  );

  const texto = await resDatos.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    // puede no ser JSON
  }

  return {
    datos: json,
    diagnostico: {
      status: resDatos.status,
      esJSON: !!json,
      camposDetectados: json && typeof json === 'object' ? Object.keys(json) : null,
      muestraCruda: texto.slice(0, 1500),
    },
  };
}

/**
 * Para casos donde no sabemos si un idOperacion corresponde a un escrito o
 * no (por ejemplo, al reparar contenido viejo ya guardado, donde no
 * quedó esa marca): probamos un endpoint y, si no trae nada, el otro.
 */
export async function obtenerTextoProbandoAmbos(cookieJar, idOperacion) {
  const r1 = await obtenerTextoOperacion(cookieJar, idOperacion);
  if (r1.contenido) return r1;
  const r2 = await obtenerTextoEscrito(cookieJar, idOperacion);
  if (r2.contenido) return r2;
  return r1;
}

/**
 * El texto que devuelve el SAC suele venir en HTML simple. Lo convertimos
 * a texto plano legible para guardarlo en LexHub.
 */
export function limpiarHtmlOperacion(html) {
  if (typeof html !== 'string' || !html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&aacute;/gi, 'á')
    .replace(/&eacute;/gi, 'é')
    .replace(/&iacute;/gi, 'í')
    .replace(/&oacute;/gi, 'ó')
    .replace(/&uacute;/gi, 'ú')
    .replace(/&ntilde;/gi, 'ñ')
    .replace(/&Ntilde;/gi, 'Ñ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
