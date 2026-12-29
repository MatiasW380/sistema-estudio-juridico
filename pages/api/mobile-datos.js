// pages/api/mobile-datos.js
// Datos para la versión móvil, siempre del usuario de la sesión:
// clientes con sus expedientes y la agenda (vencidos pendientes + próximos 14 días).
import { getClientes, getAgenda, parsearFechaArgentina } from '../../lib/googleSheets';
import { emailDeSesion } from '../../lib/sesion';

// Fecha de hoy en Argentina (UTC-3), en AAAA-MM-DD
function hoyArgentina(deltaDias = 0) {
  const d = new Date(Date.now() - 3 * 3600000 + deltaDias * 86400000);
  return d.toISOString().slice(0, 10);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const email = emailDeSesion(req);
    const [clientes, agenda] = await Promise.all([
      getClientes(email),
      getAgenda({ usuario: email }).catch(() => []),
    ]);

    const listaClientes = clientes.map((c) => ({
      id: c.ID_Cliente,
      nombre: (c.Nombre_Cliente || '').trim(),
      telefono: c.Telefono || '',
      dni: c.DNI || '',
      expedientes: (c.expedientes || []).filter((e) => e.Numero_SAC).map((e) => ({
        sac: e.Numero_SAC,
        caratula: e.Caratula || '',
        juzgado: e.Juzgado || '',
        fuero: e.Fuero || '',
      })),
    })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    const hoy = hoyArgentina();
    const hasta = hoyArgentina(14);
    const eventos = (agenda || [])
      .map((e) => ({
        id: e.ID,
        tipo: e.Tipo || 'Otro',
        titulo: e.Titulo || '',
        descripcion: e['Descripción'] || e.Descripcion || '',
        fecha: parsearFechaArgentina(e.Fecha),
        hora: e.Hora || '',
        lugar: e.Lugar || '',
        estado: e.Estado || 'Pendiente',
        sac: e.Numero_SAC || '',
        cliente: e.Cliente || '',
      }))
      .filter((e) => e.fecha && e.estado !== 'Completado' && e.estado !== 'Cancelado')
      .filter((e) => e.fecha <= hasta && (e.fecha >= hoy || e.estado === 'Pendiente'))
      .sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));

    return res.status(200).json({ clientes: listaClientes, eventos, hoy });
  } catch (error) {
    console.error('❌ /api/mobile-datos:', error);
    return res.status(500).json({ error: 'No se pudieron cargar los datos' });
  }
}
