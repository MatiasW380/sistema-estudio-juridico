// components/CalculadoraPlazo.js
// Calcula un vencimiento: "notificado el X + N días hábiles" (Córdoba).
import { useMemo, useState } from 'react';
import { calcularVencimiento, isoADDMM, aISO } from '../lib/diasHabiles';

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export default function CalculadoraPlazo({ extras = [], desdeInicial = '', diasIniciales = '', habilesInicial = true, onUsar, onAdministrar }) {
  const [desde, setDesde] = useState(desdeInicial || aISO(new Date()));
  const [dias, setDias] = useState(diasIniciales ? String(diasIniciales) : '');
  const [habiles, setHabiles] = useState(habilesInicial);

  const resultado = useMemo(() => (desde && Number(dias) > 0 ? calcularVencimiento(desde, dias, { habiles, extras }) : null), [desde, dias, habiles, extras]);
  const diaSemana = resultado?.fecha ? DIAS_SEMANA[new Date(`${resultado.fecha}T12:00:00`).getDay()] : '';

  return (
    <div className="lx-calc">
      <div className="lx-calc-titulo">Calcular vencimiento</div>
      <div className="lx-calc-fila">
        <label className="lx-calc-campo">
          <span>Notificado el</span>
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <span className="lx-calc-mas">+</span>
        <label className="lx-calc-campo lx-calc-dias">
          <span>Días</span>
          <input type="number" min="1" max="365" value={dias} onChange={(e) => setDias(e.target.value)} placeholder="5" />
        </label>
        <label className="lx-calc-campo">
          <span>Tipo</span>
          <select value={habiles ? 'h' : 'c'} onChange={(e) => setHabiles(e.target.value === 'h')}>
            <option value="h">hábiles</option>
            <option value="c">corridos</option>
          </select>
        </label>
      </div>
      {resultado && (
        <div className="lx-calc-resultado">
          <div>
            Vence el <strong>{diaSemana} {isoADDMM(resultado.fecha)}</strong>
            {onUsar && (
              <button type="button" className="lx-calc-usar" onClick={() => onUsar(resultado.fecha, { dias: Number(dias), habiles })}>Usar esta fecha</button>
            )}
          </div>
          {resultado.salteados.length > 0 && (
            <div className="lx-calc-nota">
              No se contaron: {resultado.salteados.length > 6
                ? `${resultado.salteados.length} días inhábiles (${[...new Set(resultado.salteados.map((s) => s.motivo))].join(', ')})`
                : resultado.salteados.map((s) => `${isoADDMM(s.fecha).slice(0, 5)} (${s.motivo})`).join(', ')}
            </div>
          )}
          {resultado.avisos.map((a) => <div key={a} className="lx-calc-aviso">⚠️ {a}</div>)}
          <div className="lx-calc-nota">El cómputo empieza el día siguiente a la notificación. Recordá el plazo de gracia de las dos primeras horas del día hábil siguiente.</div>
        </div>
      )}
      {onAdministrar && (
        <button type="button" className="lx-calc-link" onClick={onAdministrar}>Días inhábiles extra (feria de julio, asuetos…)</button>
      )}
    </div>
  );
}
