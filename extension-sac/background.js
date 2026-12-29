// LexHub – Conexión SAC
// 1) Cuando entrás al SAC en este navegador (vos resolvés el captcha como
//    siempre), toma la cookie .PROMETEO y la manda a tu LexHub.
// 2) Cada 4 minutos, mientras el navegador está abierto, le pide a LexHub que
//    use la sesión (así no se vence por inactividad) y reenvía la cookie si cambió.
// No guarda contraseñas ni lee nada más que esa cookie.

const SAC_DOMINIO = 'justiciacordoba.gob.ar';
const ALARMA = 'lexhub-mantener-sac';

// Dirección de LexHub por defecto (se puede cambiar desde el popup)
const LEXHUB_POR_DEFECTO = 'https://sistema-estudio-juridico-dusky.vercel.app';

async function getConfig() {
  const { lexhubUrl } = await chrome.storage.sync.get('lexhubUrl');
  return { lexhubUrl: (lexhubUrl || LEXHUB_POR_DEFECTO).replace(/\/+$/, '') };
}

async function guardarEstado(parcial) {
  const { estado = {} } = await chrome.storage.local.get('estado');
  const nuevo = { ...estado, ...parcial, actualizado: Date.now() };
  await chrome.storage.local.set({ estado: nuevo });
  const ok = nuevo.ultimoResultado === 'ok';
  chrome.action.setBadgeText({ text: ok ? '✓' : (nuevo.ultimoResultado ? '!' : '') });
  chrome.action.setBadgeBackgroundColor({ color: ok ? '#16a34a' : '#dc2626' });
  return nuevo;
}

const URLS_SAC = [
  'https://www.justiciacordoba.gob.ar/',
  'https://www.justiciacordoba.gob.ar/JusticiaCordoba/',
  'https://www.justiciacordoba.gob.ar/marcopolonet/',
  'https://justiciacordoba.gob.ar/',
];

// Todas las cookies del SAC, incluidas las "particionadas" (Chrome las separa)
async function todasLasCookiesSAC() {
  let lista = [];
  try { lista = await chrome.cookies.getAll({ domain: SAC_DOMINIO, partitionKey: {} }); } catch { /* Chrome viejo */ }
  try { lista = lista.concat(await chrome.cookies.getAll({ domain: SAC_DOMINIO })); } catch { /* nada */ }
  return lista;
}

async function leerCookieSAC() {
  // 1) pedirla por nombre en cada dirección del SAC
  for (const url of URLS_SAC) {
    try {
      const c = await chrome.cookies.get({ url, name: '.PROMETEO' });
      if (c?.value) return c.value;
    } catch { /* sigue */ }
  }
  // 2) buscarla entre todas
  const c = (await todasLasCookiesSAC()).find((x) => x.name.toUpperCase() === '.PROMETEO' && x.value);
  return c ? c.value : null;
}

async function pedirALexHub(ruta, cuerpo) {
  const { lexhubUrl } = await getConfig();
  if (!lexhubUrl) return { ok: false, motivo: 'Falta configurar la dirección de LexHub (abrí la extensión).' };
  try {
    const r = await fetch(`${lexhubUrl}${ruta}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo || {}),
    });
    if (r.status === 401) return { ok: false, motivo: 'No hay sesión de LexHub en este navegador: entrá a LexHub una vez.' };
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, motivo: datos.error || datos.mensaje || `Error ${r.status}` };
    return { ok: true, datos };
  } catch (e) {
    return { ok: false, motivo: `No se pudo contactar a LexHub (${e.message}).` };
  }
}

async function enviarSesion({ forzar = false } = {}) {
  const valor = await leerCookieSAC();
  if (!valor) {
    const nombres = (await todasLasCookiesSAC()).map((c) => `${c.name}${c.httpOnly ? '[H]' : ''}${c.partitionKey ? '[P]' : ''}@${c.domain}`);
    return guardarEstado({
      cookieSAC: false,
      ultimoResultado: 'sin-cookie',
      mensaje: `No encontré la cookie .PROMETEO. Entrá a "SAC para abogados" y volvé a tocar Conectar ahora.${nombres.length ? ` (Cookies del SAC vistas: ${[...new Set(nombres)].join(', ')})` : ' (No veo ninguna cookie del SAC.)'}`,
    });
  }
  const { ultimaEnviada } = await chrome.storage.local.get('ultimaEnviada');
  if (!forzar && ultimaEnviada === valor) return null;
  const r = await pedirALexHub('/api/sac/guardar-sesion', { cookie: `.PROMETEO=${valor}` });
  if (r.ok && r.datos?.success !== false) {
    await chrome.storage.local.set({ ultimaEnviada: valor });
    return guardarEstado({ cookieSAC: true, ultimoResultado: 'ok', ultimoEnvio: Date.now(), mensaje: 'Sesión del SAC enviada a LexHub.' });
  }
  return guardarEstado({ cookieSAC: true, ultimoResultado: 'error', mensaje: r.motivo || r.datos?.mensaje || 'LexHub no aceptó la sesión.' });
}

async function mantenerViva() {
  await enviarSesion(); // si la cookie cambió, la reenvía
  const r = await pedirALexHub('/api/sac/estado-sesion', {});
  if (!r.ok) return guardarEstado({ ultimoResultado: 'error', mensaje: r.motivo });
  if (r.datos?.activa === true) return guardarEstado({ ultimoResultado: 'ok', ultimoChequeo: Date.now(), mensaje: 'LexHub conectado al SAC.' });
  if (r.datos?.activa === false) {
    // la sesión guardada venció: si el navegador tiene una más nueva, se manda
    await chrome.storage.local.remove('ultimaEnviada');
    const enviado = await enviarSesion({ forzar: true });
    if (enviado?.ultimoResultado === 'ok') return enviado;
    return guardarEstado({ ultimoResultado: 'error', mensaje: 'La sesión del SAC venció. Volvé a entrar al SAC en este navegador.' });
  }
  return null;
}

function programarAlarma() {
  chrome.alarms.create(ALARMA, { periodInMinutes: 4, delayInMinutes: 0.2 });
}

// Al instalarla: programar el chequeo y, si el SAC ya está abierto, conectar enseguida
chrome.runtime.onInstalled.addListener(() => { programarAlarma(); enviarSesion({ forzar: true }); });
chrome.runtime.onStartup.addListener(programarAlarma);
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARMA) mantenerViva(); });

// Apenas el SAC entrega una cookie .PROMETEO nueva (al iniciar sesión), se envía
let espera = null;
chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  if (removed || !cookie.domain.includes(SAC_DOMINIO) || cookie.name.toUpperCase() !== '.PROMETEO') return;
  clearTimeout(espera);
  espera = setTimeout(() => enviarSesion(), 1500);
});

chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
  (async () => {
    if (msg?.accion === 'conectar') responder(await enviarSesion({ forzar: true }) || (await chrome.storage.local.get('estado')).estado);
    else if (msg?.accion === 'probar') responder(await mantenerViva() || (await chrome.storage.local.get('estado')).estado);
    else responder((await chrome.storage.local.get('estado')).estado || {});
  })();
  return true;
});
