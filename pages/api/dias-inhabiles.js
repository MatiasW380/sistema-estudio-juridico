// pages/api/dias-inhabiles.js
// Días inhábiles extra para el cálculo de plazos (feria de julio, asuetos del
// TSJ, días turísticos...). Se guardan en la hoja "Dias_Inhabiles":
//   Desde (AAAA-MM-DD) | Hasta (AAAA-MM-DD) | Motivo | Cargado_Por
import { readSheet, getAccessTokenForApi, SHEETS_ID } from '../../lib/googleSheets';
import { emailDeSesion } from '../../lib/sesion';

const HOJA = 'Dias_Inhabiles';
const ENCABEZADOS = ['Desde', 'Hasta', 'Motivo', 'Cargado_Por'];
const esISO = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || ''));

async function asegurarHoja(token) {
  const meta = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}?fields=sheets.properties.title`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json());
  const existe = (meta.sheets || []).some((s) => s.properties?.title === HOJA);
  if (existe) return;
  await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: HOJA } } }] }),
  });
  await escribirTodo(token, []);
}

async function escribirTodo(token, filas) {
  await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${HOJA}!A:D:clear`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${HOJA}!A1?valueInputOption=RAW`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [ENCABEZADOS, ...filas] }),
  });
  if (!r.ok) throw new Error(`No se pudo guardar (${r.status})`);
}

async function leer() {
  const filas = await readSheet(HOJA);
  return filas.slice(1)
    .map((f) => ({ desde: String(f[0] || '').trim(), hasta: String(f[1] || f[0] || '').trim(), motivo: f[2] || '', cargadoPor: f[3] || '' }))
    .filter((d) => esISO(d.desde))
    .sort((a, b) => a.desde.localeCompare(b.desde));
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      return res.status(200).json({ dias: await leer() });
    }

    const token = await getAccessTokenForApi();
    if (!token) return res.status(500).json({ error: 'Sin acceso a Google' });
    await asegurarHoja(token);
    let dias = await leer();

    if (req.method === 'POST') {
      const { desde, hasta, motivo } = req.body || {};
      const h = hasta || desde;
      if (!esISO(desde) || !esISO(h) || h < desde) return res.status(400).json({ error: 'Fechas inválidas' });
      dias.push({ desde, hasta: h, motivo: String(motivo || '').slice(0, 120), cargadoPor: emailDeSesion(req) });
    } else if (req.method === 'DELETE') {
      const { desde, hasta } = req.body || {};
      dias = dias.filter((d) => !(d.desde === desde && d.hasta === (hasta || desde)));
    } else {
      return res.status(405).json({ error: 'Método no permitido' });
    }

    dias.sort((a, b) => a.desde.localeCompare(b.desde));
    await escribirTodo(token, dias.map((d) => [d.desde, d.hasta, d.motivo, d.cargadoPor]));
    return res.status(200).json({ dias });
  } catch (error) {
    console.error('❌ /api/dias-inhabiles:', error);
    return res.status(500).json({ error: error.message || 'Error' });
  }
}
