// components/ExtensionSAC.js
// Tarjeta para instalar la extensión "LexHub – Conexión SAC".
import { useState } from 'react';

const PASOS = [
  'Tocá “Descargar extensión” y descomprimí el archivo en una carpeta que no vayas a borrar (por ejemplo, Documentos).',
  'Tocá “Copiar dirección”, pegala en la barra de Chrome y apretá Enter.',
  'Arriba a la derecha activá “Modo de desarrollador”.',
  'Tocá “Cargar extensión sin empaquetar” y elegí la carpeta del paso 1.',
  'Entrá al SAC como siempre. El ícono de la extensión muestra ✓ cuando LexHub quedó conectado.',
];

export default function ExtensionSAC() {
  const [copiado, setCopiado] = useState(false);

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText('chrome://extensions');
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setCopiado(false);
    }
  };

  return (
    <div className="lx-card lx-ext-card">
      <h3 className="lx-card-title" style={{ marginTop: 0 }}>Conexión automática con el SAC</h3>
      <p className="lx-ext-texto">
        Con la extensión instalada en Chrome, cada vez que entrás al SAC tu sesión pasa sola a LexHub
        y se mantiene activa. No hace falta copiar cookies. Se instala una sola vez.
      </p>
      <div className="lx-ext-botones">
        <a href="/lexhub-conexion-sac.zip" download className="button button-sm" style={{ textDecoration: 'none' }}>
          Descargar extensión
        </a>
        <button type="button" className="button button-secondary button-sm" onClick={copiar}>
          {copiado ? '✓ Copiada: pegala en Chrome' : 'Copiar dirección chrome://extensions'}
        </button>
      </div>
      <ol className="lx-ext-pasos">
        {PASOS.map((p) => <li key={p}>{p}</li>)}
      </ol>
      <p className="lx-ext-nota">Solo funciona en Chrome o Edge de computadora. La extensión únicamente lee la cookie de sesión del SAC y la envía a tu cuenta de LexHub.</p>
    </div>
  );
}
