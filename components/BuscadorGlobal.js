// components/BuscadorGlobal.js
// Buscador rápido: Ctrl+K (o Cmd+K) desde cualquier pantalla para saltar a un
// cliente o expediente por nombre, DNI, N° SAC, carátula o juzgado.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export default function BuscadorGlobal() {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef(null);
  const listaRef = useRef(null);
  const cargadoEn = useRef(0);

  const cargar = useCallback(async () => {
    if (items && Date.now() - cargadoEn.current < 60000) return;
    try {
      setError('');
      const r = await fetch('/api/buscador-global');
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Error');
      setItems(d.items || []);
      cargadoEn.current = Date.now();
    } catch (e) {
      setError(e.message || 'No se pudo cargar');
    }
  }, [items]);

  const abrir = useCallback(() => { setAbierto(true); setTexto(''); setSel(0); cargar(); }, [cargar]);
  const cerrar = useCallback(() => setAbierto(false), []);

  useEffect(() => {
    const alTeclear = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (abierto) cerrar(); else abrir();
      }
    };
    const alPedir = () => abrir();
    window.addEventListener('keydown', alTeclear);
    window.addEventListener('lexhub:buscar', alPedir);
    return () => { window.removeEventListener('keydown', alTeclear); window.removeEventListener('lexhub:buscar', alPedir); };
  }, [abierto, abrir, cerrar]);

  useEffect(() => { if (abierto) setTimeout(() => inputRef.current?.focus(), 10); }, [abierto]);
  useEffect(() => { const cerrarAlNavegar = () => setAbierto(false); router.events.on('routeChangeStart', cerrarAlNavegar); return () => router.events.off('routeChangeStart', cerrarAlNavegar); }, [router.events]);

  const resultados = useMemo(() => {
    if (!items) return [];
    const palabras = normalizar(texto).split(/\s+/).filter(Boolean);
    if (palabras.length === 0) return items.filter((i) => i.tipo === 'expediente').slice(0, 8);
    const soloDigitos = texto.replace(/\D/g, '');
    return items
      .map((i) => {
        const base = normalizar(`${i.titulo} ${i.detalle} ${i.id}`);
        if (!palabras.every((p) => base.includes(p))) return null;
        let puntos = 0;
        if (soloDigitos.length >= 4 && String(i.id).replace(/\D/g, '') === soloDigitos) puntos += 100;
        if (normalizar(i.titulo).startsWith(palabras[0])) puntos += 10;
        if (i.tipo === 'cliente') puntos += 1;
        return { ...i, puntos };
      })
      .filter(Boolean)
      .sort((a, b) => b.puntos - a.puntos)
      .slice(0, 30);
  }, [items, texto]);

  useEffect(() => { setSel(0); }, [texto]);
  useEffect(() => {
    const el = listaRef.current?.querySelector(`[data-i="${sel}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const ir = (item) => {
    if (!item) return;
    setAbierto(false);
    if (item.tipo === 'cliente') router.push(`/clientes/${encodeURIComponent(item.id)}`);
    else router.push(`/expediente/${encodeURIComponent(item.id)}`);
  };

  const alTeclearInput = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, resultados.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); ir(resultados[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
  };

  if (!abierto) return null;

  return (
    <div className="lx-busq-overlay" onMouseDown={cerrar}>
      <div className="lx-busq-modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Buscar">
        <div className="lx-busq-input-wrap">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            ref={inputRef}
            className="lx-busq-input"
            placeholder="Buscar cliente, DNI, N° SAC, carátula o juzgado…"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={alTeclearInput}
          />
          <kbd className="lx-busq-kbd">Esc</kbd>
        </div>
        <div className="lx-busq-lista" ref={listaRef}>
          {error && <div className="lx-busq-vacio">⚠️ {error}</div>}
          {!error && !items && <div className="lx-busq-vacio">Cargando…</div>}
          {!error && items && resultados.length === 0 && <div className="lx-busq-vacio">Sin resultados para “{texto}”.</div>}
          {!error && items && !texto && resultados.length > 0 && <div className="lx-busq-seccion">Expedientes</div>}
          {resultados.map((r, i) => (
            <button
              key={`${r.tipo}-${r.id}-${i}`}
              data-i={i}
              className={`lx-busq-item${i === sel ? ' is-sel' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => ir(r)}
            >
              <span className={`lx-busq-tipo lx-busq-tipo-${r.tipo}`}>{r.tipo === 'cliente' ? 'Cliente' : 'Expediente'}</span>
              <span className="lx-busq-textos">
                <span className="lx-busq-titulo">{r.titulo}</span>
                {r.detalle && <span className="lx-busq-detalle">{r.detalle}</span>}
              </span>
            </button>
          ))}
        </div>
        <div className="lx-busq-pie">
          <span><kbd className="lx-busq-kbd">↑</kbd><kbd className="lx-busq-kbd">↓</kbd> moverse</span>
          <span><kbd className="lx-busq-kbd">Enter</kbd> abrir</span>
          <span><kbd className="lx-busq-kbd">Ctrl</kbd>+<kbd className="lx-busq-kbd">K</kbd> abrir/cerrar</span>
        </div>
      </div>
    </div>
  );
}
