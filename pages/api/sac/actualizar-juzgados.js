// pages/api/sac/actualizar-juzgados.js
// Actualiza el nombre del juzgado de los expedientes del usuario con el que
// informa hoy el SAC (p. ej. "Juzgado de Familia 6" -> "TGA FAMILIA NRO 2 -
// JUEZ NRO. 6 - UGP"). Busca cada expediente por número en "Mis expedientes".
// Trabaja en tandas: devuelve `siguiente` para que el front vuelva a llamar.
// POST { email, desde }

import { iniciarSesionSAC, buscarExpedientePorNumero, resolverCredencialesSAC } from '../../../lib/sac';
import { getClientes, actualizarJuzgadosDesdeSAC } from '../../../lib/googleSheets';
import { emailDeSesion } from '../../../lib/sesion';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  // El usuario sale SIEMPRE de la sesión verificada, nunca del pedido
  req.body = { ...(req.body && typeof req.body === 'object' ? req.body : {}), email: emailDeSesion(req) };
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const inicio = Date.now();
  const { email } = req.body || {};
  const desde = parseInt(req.body?.desde, 10) || 0;
  if (!email) return res.status(400).json({ success: false, mensaje: 'Falta el usuario' });

  const { usuario, contraseña, error: errorCred } = await resolverCredencialesSAC(req.body);
  if (errorCred) return res.status(200).json({ success: false, mensaje: errorCred });

  try {
    const clientes = await getClientes(email);
    const numeros = [...new Set(
      clientes.flatMap((c) => (c.expedientes || []).map((e) => String(e.Numero_SAC || '').trim()))
        .filter((n) => /^\d+$/.test(n)),
    )].sort();
    if (numeros.length === 0) return res.status(200).json({ success: true, total: 0, revisados: 0, actualizados: 0, siguiente: null });

    const login = await iniciarSesionSAC(req.body, usuario, contraseña);
    if (!login.exito) {
      return res.status(200).json({ success: false, mensaje: 'No se pudo conectar al SAC. Si pide captcha, pegá tu sesión en la pantalla SAC.' });
    }

    const mapa = new Map();
    const noEncontrados = [];
    let i = desde;
    const TANDA = 6;
    while (i < numeros.length && Date.now() - inicio < 40000) {
      const tanda = numeros.slice(i, i + TANDA);
      const resultados = await Promise.all(
        tanda.map((n) => buscarExpedientePorNumero(login.cookieJar, n).then((r) => r.expediente).catch(() => null)),
      );
      tanda.forEach((n, k) => {
        const dep = resultados[k]?.dependencia;
        if (dep) mapa.set(n, dep);
        else noEncontrados.push(n);
      });
      i += tanda.length;
    }

    const actualizados = await actualizarJuzgadosDesdeSAC(mapa);
    return res.status(200).json({
      success: true,
      total: numeros.length,
      revisados: i,
      actualizados,
      noEncontrados,
      siguiente: i < numeros.length ? i : null,
    });
  } catch (error) {
    return res.status(500).json({ success: false, mensaje: `Error: ${error.message}` });
  }
}
