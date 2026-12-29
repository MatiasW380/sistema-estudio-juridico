// pages/mobile.js
// Versión móvil de LexHub: agenda de hoy y la semana, búsqueda de clientes y
// expedientes (también por juzgado) y ficha rápida con los últimos movimientos.

import { useEffect, useMemo, useState } from 'react';
import Head from 'next/head';

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fechaObj = (iso) => new Date(`${iso}T12:00:00`);
const ddmm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const fechaLarga = (iso) => {
  const d = fechaObj(iso);
  return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;
};
const sumarDias = (iso, n) => {
  const d = fechaObj(iso);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};
const limpiarSAC = (t) => String(t || '').replace(/^\[SAC:[^\]]+\]\s*/, '').trim();

function telefonoWhatsApp(tel) {
  let d = String(tel || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('9')) d = d.slice(1);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 12) {
    for (const largo of [3, 4, 2]) {
      if (d.slice(largo, largo + 2) === '15') { d = d.slice(0, largo) + d.slice(largo + 2); break; }
    }
  }
  if (d.length === 7) d = `351${d}`;
  return d.length === 10 ? `549${d}` : '';
}

const COLOR_TIPO = {
  Plazo: 'is-plazo',
  Vencimiento: 'is-plazo',
  Audiencia: 'is-audiencia',
  Pericia: 'is-pericia',
  Entrevista: 'is-entrevista',
};

function Icono({ nombre, size = 20 }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
  if (nombre === 'hoy') return <svg {...p}><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>;
  if (nombre === 'buscar') return <svg {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
  if (nombre === 'atras') return <svg {...p}><path d="M15 18l-6-6 6-6" /></svg>;
  if (nombre === 'tel') return <svg {...p}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" /></svg>;
  if (nombre === 'wa') return <svg {...p}><path d="M21 11.5a8.4 8.4 0 0 1-12.5 7.4L3 21l2.1-5.4A8.4 8.4 0 1 1 21 11.5z" /></svg>;
  if (nombre === 'recargar') return <svg {...p}><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8" /><path d="M21 3v5h-5" /></svg>;
  if (nombre === 'flecha') return <svg {...p}><path d="M9 18l6-6-6-6" /></svg>;
  return null;
}

export default function MobilePage() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [pestana, setPestana] = useState('hoy');
  const [busqueda, setBusqueda] = useState('');
  const [modoBusqueda, setModoBusqueda] = useState('todo'); // todo | juzgado
  const [juzgadoAbierto, setJuzgadoAbierto] = useState('');
  const [detalle, setDetalle] = useState(null); // { tipo: 'expediente'|'cliente', id }
  const [movimientos, setMovimientos] = useState({}); // sac -> { cargando, lista, error }
  const [abiertos, setAbiertos] = useState({});
  const [usuario, setUsuario] = useState(null);

  const cargar = async () => {
    setCargando(true);
    setError('');
    try {
      const r = await fetch('/api/mobile-datos');
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Error al cargar');
      setDatos(d);
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargar();
    try {
      const raw = document.cookie.split(';').find((c) => c.trim().startsWith('user='));
      if (raw) setUsuario(JSON.parse(decodeURIComponent(raw.split('=').slice(1).join('='))));
    } catch { /* sin datos */ }
  }, []);

  // Botón "atrás" del teléfono: cierra la ficha en lugar de salir
  useEffect(() => {
    const alVolver = () => setDetalle(null);
    window.addEventListener('popstate', alVolver);
    return () => window.removeEventListener('popstate', alVolver);
  }, []);

  const abrir = (tipo, id) => {
    window.history.pushState({ detalle: true }, '');
    setDetalle({ tipo, id });
    window.scrollTo(0, 0);
  };
  const cerrar = () => {
    if (window.history.state?.detalle) window.history.back();
    else setDetalle(null);
  };

  const salir = async () => {
    try { await fetch('/api/logout', { method: 'POST' }); } catch { /* igual */ }
    document.cookie = 'user=; path=/; max-age=0';
    window.location.href = '/login';
  };

  const clientes = datos?.clientes || [];
  const eventos = datos?.eventos || [];
  const hoy = datos?.hoy || new Date().toISOString().slice(0, 10);

  const expedientes = useMemo(() => {
    const lista = [];
    clientes.forEach((c) => c.expedientes.forEach((e) => lista.push({ ...e, clienteId: c.id, cliente: c.nombre, telefono: c.telefono })));
    return lista;
  }, [clientes]);

  // Cargar movimientos al abrir un expediente
  useEffect(() => {
    if (detalle?.tipo !== 'expediente') return;
    const sac = detalle.id;
    if (movimientos[sac]?.lista || movimientos[sac]?.cargando) return;
    setMovimientos((m) => ({ ...m, [sac]: { cargando: true } }));
    fetch(`/api/actuaciones?numeroSAC=${encodeURIComponent(sac)}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => setMovimientos((m) => ({ ...m, [sac]: ok ? { lista: d.actuaciones || [] } : { error: d.error || 'Error' } })))
      .catch((e) => setMovimientos((m) => ({ ...m, [sac]: { error: e.message } })));
  }, [detalle]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Búsqueda ----------
  const resultados = useMemo(() => {
    const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
    if (palabras.length === 0) return null;
    const coincide = (texto) => { const b = normalizar(texto); return palabras.every((p) => b.includes(p)); };
    return {
      clientes: clientes.filter((c) => coincide(`${c.nombre} ${c.dni} ${c.telefono}`)).slice(0, 30),
      expedientes: expedientes.filter((e) => coincide(`${e.sac} ${e.caratula} ${e.juzgado} ${e.cliente}`)).slice(0, 40),
    };
  }, [busqueda, clientes, expedientes]);

  const juzgados = useMemo(() => {
    const mapa = new Map();
    expedientes.forEach((e) => {
      const j = e.juzgado || 'Sin juzgado';
      if (!mapa.has(j)) mapa.set(j, []);
      mapa.get(j).push(e);
    });
    return [...mapa.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'));
  }, [expedientes]);

  // ---------- Agenda agrupada ----------
  const grupos = useMemo(() => {
    const manana = sumarDias(hoy, 1);
    const g = { vencidos: [], hoy: [], manana: [], proximos: new Map() };
    eventos.forEach((e) => {
      if (e.fecha < hoy) g.vencidos.push(e);
      else if (e.fecha === hoy) g.hoy.push(e);
      else if (e.fecha === manana) g.manana.push(e);
      else {
        if (!g.proximos.has(e.fecha)) g.proximos.set(e.fecha, []);
        g.proximos.get(e.fecha).push(e);
      }
    });
    return g;
  }, [eventos, hoy]);

  // ---------- Piezas ----------
  const TarjetaEvento = ({ e }) => {
    const exp = e.sac ? expedientes.find((x) => x.sac === e.sac) : null;
    const contenido = (
      <>
        <div className="lx-m-ev-izq">
          <span className={`lx-m-tipo ${COLOR_TIPO[e.tipo] || ''}`}>{e.tipo}</span>
          {e.hora && <span className="lx-m-hora">{e.hora}</span>}
        </div>
        <div className="lx-m-ev-cuerpo">
          <div className="lx-m-ev-titulo">{e.titulo || '(sin título)'}</div>
          <div className="lx-m-ev-sub">
            {[e.cliente || exp?.cliente, e.sac && `SAC ${e.sac}`, e.lugar].filter(Boolean).join(' · ')}
          </div>
        </div>
        {exp && <span className="lx-m-chevron"><Icono nombre="flecha" size={18} /></span>}
      </>
    );
    return exp ? (
      <button type="button" className="lx-m-evento" onClick={() => abrir('expediente', e.sac)}>{contenido}</button>
    ) : (
      <div className="lx-m-evento">{contenido}</div>
    );
  };

  const FilaExpediente = ({ e, mostrarCliente = true }) => (
    <button type="button" className="lx-m-fila" onClick={() => abrir('expediente', e.sac)}>
      <div className="lx-m-fila-cuerpo">
        <div className="lx-m-fila-titulo">{e.caratula || `Expediente ${e.sac}`}</div>
        <div className="lx-m-fila-sub">{[`SAC ${e.sac}`, e.juzgado, mostrarCliente && e.cliente].filter(Boolean).join(' · ')}</div>
      </div>
      <span className="lx-m-chevron"><Icono nombre="flecha" size={18} /></span>
    </button>
  );

  const FilaCliente = ({ c }) => (
    <button type="button" className="lx-m-fila" onClick={() => abrir('cliente', c.id)}>
      <span className="lx-m-avatar">{c.nombre.split(/\s+/).slice(0, 2).map((p) => p[0]).join('')}</span>
      <div className="lx-m-fila-cuerpo">
        <div className="lx-m-fila-titulo">{c.nombre}</div>
        <div className="lx-m-fila-sub">{[c.dni && `DNI ${c.dni}`, `${c.expedientes.length} expediente${c.expedientes.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
      </div>
      <span className="lx-m-chevron"><Icono nombre="flecha" size={18} /></span>
    </button>
  );

  const BotonesContacto = ({ telefono, nombre }) => {
    if (!telefono) return null;
    const wa = telefonoWhatsApp(telefono);
    return (
      <div className="lx-m-contacto">
        <a className="lx-m-btn-contacto" href={`tel:${String(telefono).replace(/[^\d+]/g, '')}`}><Icono nombre="tel" size={18} /> Llamar</a>
        {wa && (
          <a className="lx-m-btn-contacto is-wa" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" title={`WhatsApp a ${nombre}`}>
            <Icono nombre="wa" size={18} /> WhatsApp
          </a>
        )}
      </div>
    );
  };

  // ---------- Pantallas de detalle ----------
  const DetalleExpediente = ({ sac }) => {
    const e = expedientes.find((x) => x.sac === sac);
    const mov = movimientos[sac] || {};
    const proximos = eventos.filter((ev) => ev.sac === sac);
    if (!e) return <div className="lx-m-vacio">No encontré el expediente {sac}.</div>;
    return (
      <>
        <div className="lx-m-det-cab">
          <div className="lx-m-det-caratula">{e.caratula || `Expediente ${sac}`}</div>
          <div className="lx-m-chips">
            <span className="lx-m-chip">SAC {sac}</span>
            {e.juzgado && <span className="lx-m-chip">{e.juzgado}</span>}
          </div>
          <button type="button" className="lx-m-link-cliente" onClick={() => abrir('cliente', e.clienteId)}>
            Cliente: <strong>{e.cliente}</strong>
          </button>
          <BotonesContacto telefono={e.telefono} nombre={e.cliente} />
        </div>

        {proximos.length > 0 && (
          <section className="lx-m-seccion">
            <h3 className="lx-m-sec-titulo">En agenda</h3>
            {proximos.map((ev) => (
              <div key={ev.id} className="lx-m-evento">
                <div className="lx-m-ev-izq">
                  <span className={`lx-m-tipo ${COLOR_TIPO[ev.tipo] || ''}`}>{ev.tipo}</span>
                  <span className="lx-m-hora">{ddmm(ev.fecha)}{ev.hora ? ` ${ev.hora}` : ''}</span>
                </div>
                <div className="lx-m-ev-cuerpo"><div className="lx-m-ev-titulo">{ev.titulo}</div></div>
              </div>
            ))}
          </section>
        )}

        <section className="lx-m-seccion">
          <h3 className="lx-m-sec-titulo">Últimos movimientos</h3>
          {mov.cargando && <div className="lx-m-vacio">Cargando movimientos…</div>}
          {mov.error && <div className="lx-m-error">{mov.error}</div>}
          {mov.lista && mov.lista.length === 0 && <div className="lx-m-vacio">Sin actuaciones cargadas.</div>}
          {mov.lista && mov.lista.slice(0, 15).map((a) => {
            const clave = `${sac}-${a.ID}`;
            const texto = limpiarSAC(a.Contenido);
            const abierto = abiertos[clave];
            return (
              <button
                type="button"
                key={clave}
                className={`lx-m-mov${a.Importante === 'SI' ? ' is-importante' : ''}`}
                onClick={() => setAbiertos((x) => ({ ...x, [clave]: !x[clave] }))}
              >
                <div className="lx-m-mov-cab">
                  <span className="lx-m-mov-tipo">{a.Tipo || 'Actuación'}{a.Importante === 'SI' ? ' ★' : ''}</span>
                  <span className="lx-m-mov-fecha">{a.Fecha}</span>
                </div>
                <div className={`lx-m-mov-texto${abierto ? ' is-abierto' : ''}`}>{texto || '(sin texto)'}</div>
              </button>
            );
          })}
          {mov.lista && mov.lista.length > 15 && <div className="lx-m-nota">Se muestran los 15 movimientos más recientes.</div>}
        </section>
      </>
    );
  };

  const DetalleCliente = ({ id }) => {
    const c = clientes.find((x) => String(x.id) === String(id));
    if (!c) return <div className="lx-m-vacio">No encontré el cliente.</div>;
    return (
      <>
        <div className="lx-m-det-cab">
          <div className="lx-m-det-caratula">{c.nombre}</div>
          <div className="lx-m-chips">
            {c.dni && <span className="lx-m-chip">DNI {c.dni}</span>}
            {c.telefono && <span className="lx-m-chip">{c.telefono}</span>}
          </div>
          <BotonesContacto telefono={c.telefono} nombre={c.nombre} />
        </div>
        <section className="lx-m-seccion">
          <h3 className="lx-m-sec-titulo">Expedientes ({c.expedientes.length})</h3>
          {c.expedientes.length === 0 && <div className="lx-m-vacio">Sin expedientes cargados.</div>}
          <div className="lx-m-lista">
            {c.expedientes.map((e) => <FilaExpediente key={e.sac} e={{ ...e, cliente: c.nombre }} mostrarCliente={false} />)}
          </div>
        </section>
      </>
    );
  };

  // ---------- Render ----------
  const inicial = (usuario?.email || '?')[0].toUpperCase();

  return (
    <div className="lx-m">
      <Head>
        <title>LexHub</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#ffffff" />
      </Head>

      <header className="lx-m-header">
        {detalle ? (
          <button type="button" className="lx-m-icono-btn" onClick={cerrar} aria-label="Volver"><Icono nombre="atras" /></button>
        ) : (
          <span className="lx-m-logo">LexHub</span>
        )}
        <div className="lx-m-header-der">
          <button type="button" className="lx-m-icono-btn" onClick={cargar} aria-label="Actualizar" disabled={cargando}>
            <span className={cargando ? 'lx-m-girando' : ''}><Icono nombre="recargar" size={18} /></span>
          </button>
          <button type="button" className="lx-m-usuario" onClick={salir} title="Cerrar sesión">
            <span className="lx-m-avatar is-chico">{inicial}</span>
            <span>Salir</span>
          </button>
        </div>
      </header>

      <main className="lx-m-main">
        {error && <div className="lx-m-error">⚠️ {error} <button type="button" className="lx-m-link" onClick={cargar}>Reintentar</button></div>}
        {!datos && cargando && <div className="lx-m-vacio">Cargando…</div>}

        {datos && detalle?.tipo === 'expediente' && <DetalleExpediente sac={detalle.id} />}
        {datos && detalle?.tipo === 'cliente' && <DetalleCliente id={detalle.id} />}

        {datos && !detalle && pestana === 'hoy' && (
          <>
            <div className="lx-m-saludo">
              <div className="lx-m-saludo-fecha">{fechaLarga(hoy).replace(/^./, (x) => x.toUpperCase())}</div>
              <div className="lx-m-saludo-sub">
                {grupos.hoy.length === 0 ? 'Nada agendado para hoy' : `${grupos.hoy.length} ${grupos.hoy.length === 1 ? 'evento' : 'eventos'} hoy`}
                {grupos.vencidos.length > 0 && ` · ${grupos.vencidos.length} vencido${grupos.vencidos.length === 1 ? '' : 's'}`}
              </div>
            </div>

            {grupos.vencidos.length > 0 && (
              <section className="lx-m-seccion">
                <h3 className="lx-m-sec-titulo is-rojo">Vencidos sin completar</h3>
                {grupos.vencidos.map((e) => <TarjetaEvento key={e.id} e={{ ...e, hora: `${ddmm(e.fecha)}${e.hora ? ` ${e.hora}` : ''}` }} />)}
              </section>
            )}
            <section className="lx-m-seccion">
              <h3 className="lx-m-sec-titulo">Hoy</h3>
              {grupos.hoy.length === 0 ? <div className="lx-m-vacio">Sin plazos ni audiencias.</div> : grupos.hoy.map((e) => <TarjetaEvento key={e.id} e={e} />)}
            </section>
            {grupos.manana.length > 0 && (
              <section className="lx-m-seccion">
                <h3 className="lx-m-sec-titulo">Mañana</h3>
                {grupos.manana.map((e) => <TarjetaEvento key={e.id} e={e} />)}
              </section>
            )}
            {[...grupos.proximos.entries()].map(([fecha, lista]) => (
              <section key={fecha} className="lx-m-seccion">
                <h3 className="lx-m-sec-titulo">{fechaLarga(fecha).replace(/^./, (x) => x.toUpperCase())}</h3>
                {lista.map((e) => <TarjetaEvento key={e.id} e={e} />)}
              </section>
            ))}
            {eventos.length === 0 && <div className="lx-m-nota">No hay nada agendado en las próximas dos semanas.</div>}
          </>
        )}

        {datos && !detalle && pestana === 'buscar' && (
          <>
            <div className="lx-m-buscador">
              <Icono nombre="buscar" size={18} />
              <input
                type="search"
                value={busqueda}
                onChange={(e) => { setBusqueda(e.target.value); setJuzgadoAbierto(''); }}
                placeholder="Cliente, DNI, N° SAC, carátula o juzgado"
                enterKeyHint="search"
              />
            </div>
            {!busqueda && (
              <div className="lx-m-segmento">
                <button type="button" className={`lx-m-seg${modoBusqueda === 'todo' ? ' is-activo' : ''}`} onClick={() => { setModoBusqueda('todo'); setJuzgadoAbierto(''); }}>Clientes</button>
                <button type="button" className={`lx-m-seg${modoBusqueda === 'juzgado' ? ' is-activo' : ''}`} onClick={() => setModoBusqueda('juzgado')}>Por juzgado</button>
              </div>
            )}

            {resultados && (
              <>
                {resultados.clientes.length === 0 && resultados.expedientes.length === 0 && <div className="lx-m-vacio">Sin resultados para “{busqueda}”.</div>}
                {resultados.clientes.length > 0 && (
                  <section className="lx-m-seccion">
                    <h3 className="lx-m-sec-titulo">Clientes</h3>
                    <div className="lx-m-lista">{resultados.clientes.map((c) => <FilaCliente key={c.id} c={c} />)}</div>
                  </section>
                )}
                {resultados.expedientes.length > 0 && (
                  <section className="lx-m-seccion">
                    <h3 className="lx-m-sec-titulo">Expedientes</h3>
                    <div className="lx-m-lista">{resultados.expedientes.map((e) => <FilaExpediente key={`${e.sac}-${e.clienteId}`} e={e} />)}</div>
                  </section>
                )}
              </>
            )}

            {!resultados && modoBusqueda === 'todo' && (
              <section className="lx-m-seccion">
                <h3 className="lx-m-sec-titulo">Todos los clientes ({clientes.length})</h3>
                <div className="lx-m-lista">{clientes.map((c) => <FilaCliente key={c.id} c={c} />)}</div>
              </section>
            )}

            {!resultados && modoBusqueda === 'juzgado' && !juzgadoAbierto && (
              <section className="lx-m-seccion">
                <h3 className="lx-m-sec-titulo">Juzgados ({juzgados.length})</h3>
                <div className="lx-m-lista">
                  {juzgados.map(([j, lista]) => (
                    <button type="button" key={j} className="lx-m-fila" onClick={() => setJuzgadoAbierto(j)}>
                      <div className="lx-m-fila-cuerpo">
                        <div className="lx-m-fila-titulo">{j}</div>
                        <div className="lx-m-fila-sub">{lista.length} expediente{lista.length === 1 ? '' : 's'}</div>
                      </div>
                      <span className="lx-m-chevron"><Icono nombre="flecha" size={18} /></span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {!resultados && modoBusqueda === 'juzgado' && juzgadoAbierto && (
              <section className="lx-m-seccion">
                <button type="button" className="lx-m-link" onClick={() => setJuzgadoAbierto('')}>‹ Todos los juzgados</button>
                <h3 className="lx-m-sec-titulo">{juzgadoAbierto}</h3>
                <div className="lx-m-lista">
                  {(juzgados.find(([j]) => j === juzgadoAbierto)?.[1] || []).map((e) => <FilaExpediente key={`${e.sac}-${e.clienteId}`} e={e} />)}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {!detalle && (
        <nav className="lx-m-nav">
          <button type="button" className={`lx-m-nav-btn${pestana === 'hoy' ? ' is-activo' : ''}`} onClick={() => setPestana('hoy')}>
            <Icono nombre="hoy" /> <span>Agenda</span>
          </button>
          <button type="button" className={`lx-m-nav-btn${pestana === 'buscar' ? ' is-activo' : ''}`} onClick={() => setPestana('buscar')}>
            <Icono nombre="buscar" /> <span>Buscar</span>
          </button>
        </nav>
      )}
    </div>
  );
}
