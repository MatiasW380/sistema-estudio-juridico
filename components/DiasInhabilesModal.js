// components/DiasInhabilesModal.js
// Administrar los días inhábiles extra (hoja "Dias_Inhabiles").
import { useState } from 'react';
import { isoADDMM } from '../lib/diasHabiles';

export default function DiasInhabilesModal({ dias = [], onCambio, onCerrar }) {
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const enviar = async (metodo, cuerpo) => {
    setGuardando(true); setError('');
    try {
      const r = await fetch('/api/dias-inhabiles', { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Error');
      onCambio(d.dias || []);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setGuardando(false);
    }
  };

  const agregar = async (e) => {
    e.preventDefault();
    if (!desde) return;
    if (await enviar('POST', { desde, hasta: hasta || desde, motivo })) { setDesde(''); setHasta(''); setMotivo(''); }
  };

  return (
    <div className="lx-modal-overlay" style={{ zIndex: 1200 }} onClick={onCerrar}>
      <div className="lx-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lx-modal-head">
          <h2>Días inhábiles extra</h2>
          <button type="button" className="lx-icon-btn" onClick={onCerrar} aria-label="Cerrar">×</button>
        </div>
        <p className="dash-hint" style={{ marginTop: 0 }}>
          Ya se descuentan sábados, domingos, toda la feria de enero y los feriados nacionales.
          Acá cargá lo que fija el TSJ cada año (feria de invierno, asuetos) y los días turísticos.
        </p>
        <form onSubmit={agregar} className="lx-calc-fila" style={{ alignItems: 'flex-end', marginBottom: '12px' }}>
          <label className="lx-calc-campo"><span>Desde</span><input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} required /></label>
          <label className="lx-calc-campo"><span>Hasta (opcional)</span><input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} /></label>
          <label className="lx-calc-campo" style={{ flex: 1, minWidth: '160px' }}><span>Motivo</span><input type="text" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Feria de invierno" /></label>
          <button type="submit" className="button button-sm" disabled={guardando}>{guardando ? '…' : 'Agregar'}</button>
        </form>
        {error && <div className="alert alert-urgent">{error}</div>}
        {dias.length === 0 ? (
          <div className="lx-empty">No hay días extra cargados.</div>
        ) : (
          <div className="lx-inhabiles-lista">
            {dias.map((d) => (
              <div key={`${d.desde}-${d.hasta}`} className="lx-inhabiles-item">
                <span><strong>{isoADDMM(d.desde)}{d.hasta && d.hasta !== d.desde ? ` al ${isoADDMM(d.hasta)}` : ''}</strong> · {d.motivo || 'Día inhábil'}</span>
                <button type="button" className="lx-icon-btn lx-text-danger" disabled={guardando} onClick={() => enviar('DELETE', { desde: d.desde, hasta: d.hasta })} title="Quitar">×</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
