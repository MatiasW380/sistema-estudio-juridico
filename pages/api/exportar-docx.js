// pages/api/exportar-docx.js
// Convierte un texto de LexHub (escrito o informe de la IA) en un archivo Word.
// POST { numeroSAC, texto, tipo: 'escrito' | 'informe', titulo }
import {
  AlignmentType, Document, Footer, Packer, PageNumber, Paragraph, TextRun,
} from 'docx';
import { getClientes } from '../../lib/googleSheets';
import { emailDeSesion } from '../../lib/sesion';

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } };

const CM = 567; // twips por centímetro
const FUENTE = 'Times New Roman';
const TAM = 24; // 12 pt (medios puntos)

// **negrita**, *cursiva*, __subrayado__ -> TextRun
function corridas(texto, base = {}) {
  const partes = [];
  const re = /(\[COMPLETAR[^\]]*\]|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*)/g;
  let pos = 0;
  let m;
  while ((m = re.exec(texto))) {
    if (m.index > pos) partes.push(new TextRun({ text: texto.slice(pos, m.index), font: FUENTE, size: TAM, ...base }));
    const t = m[0];
    if (t.startsWith('[COMPLETAR')) partes.push(new TextRun({ text: t, highlight: 'yellow', font: FUENTE, size: TAM, ...base }));
    else if (t.startsWith('**')) partes.push(new TextRun({ text: t.slice(2, -2), bold: true, font: FUENTE, size: TAM, ...base }));
    else if (t.startsWith('__')) partes.push(new TextRun({ text: t.slice(2, -2), underline: {}, font: FUENTE, size: TAM, ...base }));
    else partes.push(new TextRun({ text: t.slice(1, -1), italics: true, font: FUENTE, size: TAM, ...base }));
    pos = m.index + t.length;
  }
  if (pos < texto.length) partes.push(new TextRun({ text: texto.slice(pos), font: FUENTE, size: TAM, ...base }));
  return partes;
}

const esTitulo = (l) => {
  const t = l.replace(/[*_#]/g, '').trim();
  if (!t || t.length > 90) return false;
  if (/^(#{1,3}\s)/.test(l)) return true;
  if (/^[IVXLC]+[.)-]\s+\S/.test(t) && t === t.toUpperCase()) return true;
  return t === t.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(t) && !/[.:,;]$/.test(t) && t.split(/\s+/).length <= 10;
};

function parrafosEscrito(texto) {
  const lineas = texto.replace(/\r/g, '').split('\n');
  const out = [];
  lineas.forEach((linea, i) => {
    const l = linea.trim();
    if (!l) return;
    const limpio = l.replace(/^#{1,3}\s*/, '');
    const espaciado = { line: 360, after: 120 };
    if (/^SUMA\s*:/i.test(limpio)) {
      out.push(new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 360 }, children: corridas(limpio.replace(/\*\*/g, ''), { bold: true }) }));
    } else if (i <= 3 && /^(señor|señora|sr\.|sra\.|excma|excmo|v\.s\.)/i.test(limpio) && limpio.length < 60) {
      out.push(new Paragraph({ spacing: { after: 240 }, children: corridas(limpio, { bold: true }) }));
    } else if (/ser[áa] justicia/i.test(limpio) && limpio.length < 80) {
      out.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 2 * CM }, spacing: { ...espaciado, before: 120 }, children: corridas(limpio) }));
    } else if (esTitulo(l)) {
      out.push(new Paragraph({ spacing: { before: 240, after: 120 }, keepNext: true, children: corridas(limpio.replace(/\*\*/g, ''), { bold: true }) }));
    } else {
      out.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 2 * CM }, spacing: espaciado, children: corridas(limpio) }));
    }
  });
  return out;
}

function parrafosInforme(texto, encabezado) {
  const out = [
    new Paragraph({ spacing: { after: 60 }, children: corridas(encabezado.titulo, { bold: true, size: 30 }) }),
    new Paragraph({ spacing: { after: 60 }, children: corridas(encabezado.caratula, { size: 22, color: '444444' }) }),
    new Paragraph({ spacing: { after: 360 }, children: corridas(encabezado.detalle, { size: 20, color: '666666' }) }),
  ];
  texto.replace(/\r/g, '').split('\n').forEach((linea) => {
    const l = linea.trim();
    if (!l) return;
    const limpio = l.replace(/^#{1,3}\s*/, '');
    if (esTitulo(l)) out.push(new Paragraph({ spacing: { before: 240, after: 100 }, keepNext: true, children: corridas(limpio.replace(/\*\*/g, ''), { bold: true, size: 26 }) }));
    else if (/^[-•]\s+/.test(limpio)) out.push(new Paragraph({ bullet: { level: 0 }, spacing: { after: 80, line: 300 }, children: corridas(limpio.replace(/^[-•]\s+/, '')) }));
    else out.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 120, line: 320 }, children: corridas(limpio) }));
  });
  return out;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const { numeroSAC, texto, tipo = 'escrito', titulo = '' } = req.body || {};
    if (!texto || !String(texto).trim()) return res.status(400).json({ error: 'No hay texto para exportar' });

    let expediente = null;
    if (numeroSAC) {
      for (const c of await getClientes(emailDeSesion(req))) {
        const e = (c.expedientes || []).find((x) => x.Numero_SAC === numeroSAC);
        if (e) { expediente = e; break; }
      }
      if (!expediente) return res.status(403).json({ error: 'No tenés acceso a este expediente' });
    }

    const hoy = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('/');
    const children = tipo === 'escrito'
      ? parrafosEscrito(String(texto))
      : parrafosInforme(String(texto), {
        titulo: titulo || 'Informe',
        caratula: expediente?.Caratula || '',
        detalle: [numeroSAC && `Expte. N° ${numeroSAC}`, expediente?.Juzgado, `Generado el ${hoy}`].filter(Boolean).join(' · '),
      });

    const doc = new Document({
      creator: 'LexHub',
      title: titulo || (tipo === 'escrito' ? 'Escrito' : 'Informe'),
      styles: { default: { document: { run: { font: FUENTE, size: TAM } } } },
      sections: [{
        properties: {
          page: {
            size: { width: 21 * CM, height: 29.7 * CM },
            margin: { top: 3 * CM, bottom: 2.5 * CM, left: tipo === 'escrito' ? 4 * CM : 2.5 * CM, right: 2 * CM },
          },
        },
        footers: {
          default: new Footer({
            children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT], font: FUENTE, size: 18, color: '888888' })] })],
          }),
        },
        children,
      }],
    });

    const buffer = await Packer.toBuffer(doc);
    const base = (tipo === 'escrito' ? (String(texto).match(/SUMA\s*:\s*([^\n]+)/i)?.[1] || 'Escrito') : (titulo || 'Informe'))
      .replace(/[^\wÁÉÍÓÚÑáéíóúñ\s-]/g, '').trim().slice(0, 60) || 'Documento';
    const nombre = `${base}${numeroSAC ? ` - ${numeroSAC}` : ''}.docx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="documento.docx"; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    return res.status(200).send(buffer);
  } catch (error) {
    console.error('❌ /api/exportar-docx:', error);
    return res.status(500).json({ error: 'No se pudo generar el Word' });
  }
}
