// pages/api/buscador-global.js
// Lista liviana de clientes y expedientes visibles para el usuario de la
// sesión, para el buscador rápido (Ctrl+K). El filtrado se hace en el navegador.
import { getClientes } from '../../lib/googleSheets';
import { emailDeSesion } from '../../lib/sesion';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const clientes = await getClientes(emailDeSesion(req));
    const items = [];
    for (const c of clientes) {
      items.push({
        tipo: 'cliente',
        id: c.ID_Cliente,
        titulo: c.Nombre_Cliente || `Cliente ${c.ID_Cliente}`,
        detalle: [c.DNI && `DNI ${c.DNI}`, c.Telefono].filter(Boolean).join(' · '),
      });
      for (const e of c.expedientes || []) {
        items.push({
          tipo: 'expediente',
          id: e.Numero_SAC,
          titulo: e.Caratula || `Expediente ${e.Numero_SAC}`,
          detalle: [`SAC ${e.Numero_SAC}`, e.Juzgado, c.Nombre_Cliente].filter(Boolean).join(' · '),
        });
      }
    }
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.status(200).json({ items });
  } catch (error) {
    console.error('❌ /api/buscador-global:', error);
    return res.status(500).json({ error: 'No se pudo cargar el buscador' });
  }
}
