// pages/api/login.js
// Autentica (email + PIN contra la hoja "Usuarios") y abre una sesión firmada
// en una cookie HttpOnly que el navegador no puede leer ni modificar.

import { verificarUsuario, readSheet } from '../../lib/googleSheets';
import { COOKIE_SESION, DURACION_SESION_SEG, firmarSesion } from '../../lib/sesionToken';

function cookie(nombre, valor, { httpOnly = true, maxAge = DURACION_SESION_SEG } = {}) {
  const partes = [`${nombre}=${valor}`, 'Path=/', `Max-Age=${maxAge}`, 'SameSite=Lax'];
  if (process.env.NODE_ENV === 'production') partes.push('Secure');
  if (httpOnly) partes.push('HttpOnly');
  return partes.join('; ');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '').trim();
    if (!email || !pin) return res.status(400).json({ error: 'Email y PIN son obligatorios' });

    let usuario = await verificarUsuario(email, pin);

    if (!usuario) {
      // ¿Falló Google Sheets o el PIN está mal? Si la hoja no se pudo leer,
      // se puede entrar con el usuario de emergencia configurado en Vercel
      // (LEXHUB_ADMIN_EMAIL / LEXHUB_ADMIN_PIN). Nunca está en el código.
      const filas = await readSheet('Usuarios');
      if (filas.length < 2) {
        const adminEmail = String(process.env.LEXHUB_ADMIN_EMAIL || '').trim().toLowerCase();
        const adminPin = String(process.env.LEXHUB_ADMIN_PIN || '').trim();
        if (adminEmail && adminPin && email === adminEmail && pin === adminPin) {
          usuario = { email: adminEmail, rol: 'admin', activo: 'SI' };
        } else {
          return res.status(503).json({ error: 'No se pudo leer la hoja de usuarios (error temporal de Google). Probá de nuevo en un momento.' });
        }
      } else {
        return res.status(401).json({ error: 'Usuario o PIN incorrectos' });
      }
    }

    const token = await firmarSesion({ email: usuario.email, rol: usuario.rol });
    const datosVisibles = encodeURIComponent(JSON.stringify({ email: String(usuario.email).trim().toLowerCase(), rol: usuario.rol, activo: 'SI' }));
    res.setHeader('Set-Cookie', [
      cookie(COOKIE_SESION, token),
      // Copia legible solo para mostrar el nombre en pantalla; el servidor no la usa
      cookie('user', datosVisibles, { httpOnly: false }),
    ]);
    return res.status(200).json({ usuario: { email: usuario.email, rol: usuario.rol } });
  } catch (error) {
    console.error('❌ Error en /api/login:', error);
    return res.status(500).json({ error: 'Error al verificar el usuario' });
  }
}
