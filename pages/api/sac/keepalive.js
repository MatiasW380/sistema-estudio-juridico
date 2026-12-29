// pages/api/sac/keepalive.js
// Mantiene vivas las sesiones del SAC guardadas aunque nadie tenga LexHub ni
// Chrome abiertos. Lo llama un servicio de ping externo (p. ej. cron-job.org)
// cada 10 minutos con el secreto:
//   GET /api/sac/keepalive?clave=EL_SECRETO   (o header Authorization: Bearer EL_SECRETO)
// El secreto se configura en Vercel como variable LEXHUB_KEEPALIVE_SECRET.
// Sin esa variable, la ruta no hace nada.

import { readSheet } from '../../../lib/googleSheets';
import { parsearSesionPegada, armarCookieJarDeSesion, obtenerExpedientesConNovedades } from '../../../lib/sac';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  const limpiar = (t) => String(t || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
  const secreto = limpiar(process.env.LEXHUB_KEEPALIVE_SECRET);
  const recibido = limpiar(req.query.clave) || limpiar(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  if (!secreto) {
    return res.status(401).json({ error: 'No autorizado', motivo: 'Falta la variable LEXHUB_KEEPALIVE_SECRET en Vercel (o falta hacer Redeploy).' });
  }
  if (secreto.length < 16 || recibido !== secreto) {
    return res.status(401).json({ error: 'No autorizado', motivo: 'La clave de la URL no coincide con LEXHUB_KEEPALIVE_SECRET.' });
  }

  try {
    const filas = await readSheet('Usuarios');
    const enc = filas[0] || [];
    const iEmail = enc.indexOf('Email');
    const iSesion = enc.indexOf('SESION_SAC');
    if (iEmail === -1 || iSesion === -1) return res.status(200).json({ procesados: 0 });

    const conSesion = filas.slice(1)
      .map((f) => ({ email: f[iEmail], pegada: parsearSesionPegada(f[iSesion]) }))
      .filter((u) => u.email && u.pegada);

    const resultados = await Promise.all(conSesion.map(async (u) => {
      try {
        const { diagnostico } = await obtenerExpedientesConNovedades(await armarCookieJarDeSesion(u.pegada), 1);
        return diagnostico.esJSON ? 'activa' : 'vencida';
      } catch {
        return 'error';
      }
    }));

    const resumen = resultados.reduce((acc, r) => ({ ...acc, [r]: (acc[r] || 0) + 1 }), {});
    return res.status(200).json({ procesados: conSesion.length, ...resumen, hora: new Date().toISOString() });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
