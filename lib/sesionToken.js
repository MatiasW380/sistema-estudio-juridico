// lib/sesionToken.js
// Firma y verificación de la sesión de LexHub (HMAC-SHA256 con Web Crypto).
// Funciona igual en el middleware (Edge) y en las APIs (Node 18+).
//
// El secreto sale de AUTH_SECRET y, si no está configurado, de la clave de la
// cuenta de servicio de Google que ya tiene el proyecto (nunca llega al navegador).

export const COOKIE_SESION = 'lexhub_sesion';
export const DURACION_SESION_SEG = 30 * 24 * 60 * 60; // 30 días

function secreto() {
  return process.env.AUTH_SECRET || process.env.GOOGLE_SERVICE_ACCOUNT || process.env.GOOGLE_PRIVATE_KEY || '';
}

const enc = new TextEncoder();

function aBase64Url(bytes) {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deBase64Url(texto) {
  const b64 = texto.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((texto.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function clave() {
  const s = secreto();
  if (!s) throw new Error('Falta el secreto de sesión (AUTH_SECRET)');
  return crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function firmarSesion({ email, rol }) {
  const datos = { e: String(email || '').trim().toLowerCase(), r: rol || 'usuario', x: Math.floor(Date.now() / 1000) + DURACION_SESION_SEG };
  const cuerpo = aBase64Url(enc.encode(JSON.stringify(datos)));
  const firma = new Uint8Array(await crypto.subtle.sign('HMAC', await clave(), enc.encode(cuerpo)));
  return `${cuerpo}.${aBase64Url(firma)}`;
}

// Devuelve { email, rol } si el token es válido y no venció; si no, null.
export async function verificarSesion(token) {
  try {
    const [cuerpo, firma] = String(token || '').split('.');
    if (!cuerpo || !firma) return null;
    const ok = await crypto.subtle.verify('HMAC', await clave(), deBase64Url(firma), enc.encode(cuerpo));
    if (!ok) return null;
    const datos = JSON.parse(new TextDecoder().decode(deBase64Url(cuerpo)));
    if (!datos?.e || !datos?.x || datos.x < Math.floor(Date.now() / 1000)) return null;
    return { email: datos.e, rol: datos.r || 'usuario' };
  } catch {
    return null;
  }
}
