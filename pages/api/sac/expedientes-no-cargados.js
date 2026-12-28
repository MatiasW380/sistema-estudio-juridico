// pages/api/sac/expedientes-no-cargados.js
// Lista los expedientes que el SAC informa (con novedades o con cédulas
// recientes) y que todavía no están cargados en LexHub, junto con los
// clientes del usuario para poder sugerir a cuál pertenece cada uno.
// Solo lectura: no escribe nada.

import { iniciarSesionSAC, obtenerExpedientesConNovedades, obtenerCedulas, resolverCredencialesSAC } from '../../../lib/sac';
import { readSheet, getClientes } from '../../../lib/googleSheets';

export const config = { maxDuration: 30 };

// "TGA FAMILIA NRO 1 - JUEZ NRO. 3 - UGD" -> "Familia"
function adivinarFuero(dependencia = '') {
  const d = dependencia.toUpperCase();
  if (/FAMILIA|VIOLENCIA|MEDIACI/.test(d)) return 'Familia';
  if (/LABORAL|TRABAJO|CONCILIACI/.test(d)) return 'Laboral';
  if (/PENAL|CONTROL|INSTRUCCI|FISCAL/.test(d)) return 'Penal';
  if (/CIVIL|COMERCIAL|CONCURSO/.test(d)) return 'Civil';
  if (/CONTENCIOSO/.test(d)) return 'Contencioso administrativo';
  return '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const email = req.body?.email;
  if (!email) return res.status(400).json({ success: false, mensaje: 'Falta el usuario' });

  const { usuario, contraseña, error: errorCred } = await resolverCredencialesSAC(req.body);
  if (errorCred) return res.status(200).json({ success: false, mensaje: errorCred });

  try {
    const login = await iniciarSesionSAC(req.body, usuario, contraseña);
    if (!login.exito) {
      return res.status(200).json({ success: false, mensaje: 'No se pudo conectar al SAC. Si pide captcha, pegá tu sesión en la pantalla SAC.' });
    }

    const [rExp, rCed, filas, clientes] = await Promise.all([
      obtenerExpedientesConNovedades(login.cookieJar, 500),
      obtenerCedulas(login.cookieJar, 200),
      readSheet('Clientes_y_Expedientes'),
      getClientes(email),
    ]);
    if (!rExp.diagnostico.esJSON) {
      return res.status(200).json({ success: false, mensaje: 'El SAC no devolvió la lista de expedientes. Probá de nuevo en un momento.' });
    }
    if (filas.length < 2) {
      return res.status(200).json({ success: false, mensaje: 'No se pudo leer Google Sheets (error temporal). Probá de nuevo.' });
    }

    // Todo lo que ya existe en LexHub (de cualquier usuario) no se ofrece
    const headers = filas[0];
    const idxSAC = headers.indexOf('Numero_SAC');
    const cargados = new Set(filas.slice(1).map((f) => String(f[idxSAC] || '').trim()).filter(Boolean));

    const porNumero = new Map();
    for (const e of rExp.expedientes || []) {
      const numero = String(e.numeroExpediente || '').trim();
      if (!numero || cargados.has(numero) || porNumero.has(numero)) continue;
      porNumero.set(numero, {
        numeroSAC: numero,
        caratula: (e.caratula || '').replace(/\s+/g, ' ').trim(),
        juzgado: (e.dependencia || '').trim(),
        fuero: adivinarFuero(e.dependencia),
        estado: e.estado || '',
        origen: 'novedades',
      });
    }
    // Expedientes que solo aparecen por una cédula reciente
    for (const c of rCed.cedulas || []) {
      const numero = String(c.numeroExpediente || '').trim();
      if (!numero || cargados.has(numero)) continue;
      const existente = porNumero.get(numero);
      if (existente) { existente.tieneCedula = true; continue; }
      porNumero.set(numero, {
        numeroSAC: numero,
        caratula: (c.caratula || '').replace(/\s+/g, ' ').trim(),
        juzgado: (c.dependencia || c.tribunal || '').trim(),
        fuero: adivinarFuero(c.dependencia || c.tribunal || ''),
        estado: '',
        origen: 'cedula',
        tieneCedula: true,
      });
    }

    const listaClientes = (clientes || [])
      .filter((c) => c.ID_Cliente && c.Nombre_Cliente)
      .map((c) => ({
        id: c.ID_Cliente,
        nombre: c.Nombre_Cliente,
        dni: c.DNI || '',
        telefono: c.Telefono || '',
        compartidos: c.Usuarios_Compartidos || '',
        expedientes: (c.expedientes || []).map((e) => String(e.Numero_SAC || '').trim()).filter(Boolean),
      }));

    return res.status(200).json({
      success: true,
      expedientes: [...porNumero.values()],
      clientes: listaClientes,
    });
  } catch (error) {
    return res.status(500).json({ success: false, mensaje: `Error: ${error.message}` });
  }
}
