// pages/api/sac/expedientes-no-cargados.js
// Lista los expedientes que el SAC informa (con novedades o con cédulas
// recientes) y que todavía no están cargados en LexHub, junto con los
// clientes del usuario para poder sugerir a cuál pertenece cada uno.
// Solo lectura: no escribe nada.

import { iniciarSesionSAC, obtenerExpedientesConNovedades, obtenerCedulas, listarMisExpedientes, resolverCredencialesSAC } from '../../../lib/sac';
import { readSheet, getClientes } from '../../../lib/googleSheets';
import { emailDeSesion } from '../../../lib/sesion';

export const config = { maxDuration: 60 };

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
  // El usuario sale SIEMPRE de la sesión verificada, nunca del pedido
  req.body = { ...(req.body && typeof req.body === 'object' ? req.body : {}), email: emailDeSesion(req) };
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const inicio = Date.now();
  const email = req.body?.email;
  // Con codigoLocalidad se recorre "Mis expedientes" de esa localidad (todos,
  // en tandas: el front vuelve a llamar con desdePagina hasta que no queden).
  // Sin localidad se usan los expedientes con novedades y cédulas recientes.
  const codigoLocalidad = String(req.body?.codigoLocalidad || '').trim();
  const desdePagina = parseInt(req.body?.desdePagina, 10) || 0;
  if (!email) return res.status(400).json({ success: false, mensaje: 'Falta el usuario' });

  const { usuario, contraseña, error: errorCred } = await resolverCredencialesSAC(req.body);
  if (errorCred) return res.status(200).json({ success: false, mensaje: errorCred });

  try {
    const login = await iniciarSesionSAC(req.body, usuario, contraseña);
    if (!login.exito) {
      return res.status(200).json({ success: false, mensaje: 'No se pudo conectar al SAC. Si pide captcha, pegá tu sesión en la pantalla SAC.' });
    }

    const [filas, clientes] = await Promise.all([readSheet('Clientes_y_Expedientes'), getClientes(email)]);
    if (filas.length < 2) {
      return res.status(200).json({ success: false, mensaje: 'No se pudo leer Google Sheets (error temporal). Probá de nuevo.' });
    }

    // Todo lo que ya existe en LexHub (de cualquier usuario) no se ofrece
    const headers = filas[0];
    const idxSAC = headers.indexOf('Numero_SAC');
    const cargados = new Set(filas.slice(1).map((f) => String(f[idxSAC] || '').trim()).filter(Boolean));
    const porNumero = new Map();
    const agregarExpediente = (e, origen) => {
      const numero = String(e.numeroExpediente || '').trim();
      if (!numero || cargados.has(numero) || porNumero.has(numero)) return;
      porNumero.set(numero, {
        numeroSAC: numero,
        caratula: (e.caratula || '').replace(/\s+/g, ' ').trim(),
        juzgado: (e.dependencia || '').trim(),
        fuero: adivinarFuero(e.dependencia),
        estado: e.estado || '',
        origen,
      });
    };

    let siguientePagina = null;
    let revisados = 0;
    let errorParcial = '';
    if (codigoLocalidad) {
      const r = await listarMisExpedientes(login.cookieJar, codigoLocalidad, { desdePagina, hastaMs: inicio + 42000 });
      r.expedientes.forEach((e) => agregarExpediente(e, 'mis-expedientes'));
      siguientePagina = r.siguientePagina;
      revisados = r.expedientes.length;
      errorParcial = r.error || '';
      if (r.error && r.expedientes.length === 0) {
        return res.status(200).json({ success: false, mensaje: r.error });
      }
    } else {
      const [rExp, rCed] = await Promise.all([
        obtenerExpedientesConNovedades(login.cookieJar, 500),
        obtenerCedulas(login.cookieJar, 200),
      ]);
      if (!rExp.diagnostico.esJSON) {
        return res.status(200).json({ success: false, mensaje: 'El SAC no devolvió la lista de expedientes. Probá de nuevo en un momento.' });
      }
      (rExp.expedientes || []).forEach((e) => agregarExpediente(e, 'novedades'));
      // Expedientes que solo aparecen por una cédula reciente
      for (const c of rCed.cedulas || []) {
        const numero = String(c.numeroExpediente || '').trim();
        if (!numero || cargados.has(numero)) continue;
        const existente = porNumero.get(numero);
        if (existente) { existente.tieneCedula = true; continue; }
        agregarExpediente({ ...c, dependencia: c.dependencia || c.tribunal || '' }, 'cedula');
        porNumero.get(numero).tieneCedula = true;
      }
      revisados = (rExp.expedientes || []).length;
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
      siguientePagina,
      revisados,
      errorParcial,
    });
  } catch (error) {
    return res.status(500).json({ success: false, mensaje: `Error: ${error.message}` });
  }
}
