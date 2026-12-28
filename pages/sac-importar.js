// pages/sac-importar.js
// Expedientes que el SAC informa y que todavía no están en LexHub, con un
// botón para agregar cada uno (sugiere el cliente y siempre pide confirmar).

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { ArrowRight, Check, FolderPlus, RefreshCw, Search, UserPlus, X } from 'lucide-react';

function parseUserFromCookie(rawCookie = '') {
  const c = rawCookie.split(';').find((x) => x.trim().startsWith('user='));
  if (!c) return null;
  try {
    const data = JSON.parse(decodeURIComponent(c.split('=').slice(1).join('=')));
    return data?.email ? data : null;
  } catch {
    return null;
  }
}

export async function getServerSideProps(context) {
  const user = parseUserFromCookie(context.req.headers.cookie || '');
  if (!user?.email) return { redirect: { destination: '/login', permanent: false } };
  return { props: { usuarioEmail: user.email } };
}

// ---------- Coincidencia de nombres ----------
const IGNORAR = new Set([
  'DEL', 'LAS', 'LOS', 'OTRO', 'OTROS', 'OTRA', 'OTRAS', 'SOLICITA', 'HOMOLOGACION', 'DIVORCIO', 'VINCULAR',
  'CONTENCIOSO', 'ALIMENTOS', 'REGIMEN', 'COMUNICACION', 'CUIDADO', 'PERSONAL', 'PRIVACION', 'RESPONSABILIDAD',
  'PARENTAL', 'ETAPA', 'PREVIA', 'MEDIACION', 'LEGAJO', 'FAMILIA', 'EXPTE', 'LEY', 'ACTOS', 'PROCEDIMIENTO',
  'VIOLENCIA', 'FILIACION', 'IMPUGNACION', 'EJECUCION', 'INCIDENTE', 'MEDIDAS', 'CAUTELARES', 'SUCESORIOS', 'DECLARATORIA',
  'HEREDEROS', 'COMPENSACION', 'ECONOMICA', 'BIENES', 'DIVISION', 'CONDOMINIO', 'GENERO', 'AUMENTO', 'CUOTA', 'ALIMENTARIA',
]);
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const palabras = (t) => normalizar(t).split(/[^A-ZÑ]+/).filter((p) => p.length >= 3 && !IGNORAR.has(p));

function sugerirClientes(caratula, clientes) {
  const enCaratula = new Set(palabras(caratula));
  // Números de expediente citados en la carátula ("EXPTE. N° 6432666")
  const citados = new Set((normalizar(caratula).match(/\d{5,}/g) || []));
  return clientes
    .map((c) => {
      const delNombre = [...new Set(palabras(c.nombre))];
      const coinciden = delNombre.filter((p) => enCaratula.has(p)).length;
      const apellido = palabras(c.nombre)[0];
      const coincideApellido = !!apellido && enCaratula.has(apellido);
      const expedienteCitado = (c.expedientes || []).some((n) => citados.has(n));
      const puntaje = (expedienteCitado ? 10 : 0) + coinciden + (coincideApellido ? 0.5 : 0);
      let motivo = '';
      if (expedienteCitado) motivo = 'La carátula cita un expediente suyo';
      else if (coinciden >= 2) motivo = 'Nombre parecido';
      else if (coincideApellido) motivo = 'Mismo apellido';
      return { ...c, puntaje, motivo };
    })
    .filter((c) => c.motivo)
    .sort((a, b) => b.puntaje - a.puntaje)
    .slice(0, 5);
}

// "PEREZ, JUAN CARLOS C/ GOMEZ, ANA - ALIMENTOS" -> "PEREZ Juan Carlos"
function primeraParte(caratula = '') {
  let p = caratula.split(/\s+C\/\s+|\s+-\s+|\s+–\s+|\s+Y OTRO/i)[0] || '';
  p = p.replace(/\s+/g, ' ').trim();
  const [apellido, nombres] = p.split(',').map((x) => (x || '').trim());
  if (!nombres) return p;
  const tit = nombres.toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
  return `${apellido.toUpperCase()} ${tit}`;
}

export default function SacImportar({ usuarioEmail }) {
  const router = useRouter();
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [expedientes, setExpedientes] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [agregados, setAgregados] = useState({}); // numeroSAC -> { clienteId }
  const [editando, setEditando] = useState(null); // expediente abierto en la ventana
  const [form, setForm] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState('');

  const cargar = async () => {
    setCargando(true);
    setError('');
    try {
      const r = await fetch('/api/sac/expedientes-no-cargados', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: usuarioEmail }),
      });
      const texto = await r.text();
      let d;
      try { d = JSON.parse(texto); } catch { throw new Error(`el servidor no respondió a tiempo (status ${r.status})`); }
      if (!d.success) throw new Error(d.mensaje || 'No se pudo consultar el SAC');
      setExpedientes(d.expedientes || []);
      setClientes(d.clientes || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { cargar(); }, []);

  const filtrados = useMemo(() => {
    const q = normalizar(busqueda.trim());
    return expedientes.filter((e) => !q || normalizar(`${e.numeroSAC} ${e.caratula} ${e.juzgado}`).includes(q));
  }, [expedientes, busqueda]);

  const abrir = (exp) => {
    const sugeridos = sugerirClientes(exp.caratula, clientes);
    setMensaje('');
    setEditando({ ...exp, sugeridos });
    setForm({
      caratula: exp.caratula,
      juzgado: exp.juzgado,
      fuero: exp.fuero,
      // Nunca se elige un cliente sin que lo confirmes: arranca sin selección
      // si hay dudas, o con "cliente nuevo" si no hay parecidos.
      modo: sugeridos.length ? '' : 'nuevo',
      clienteId: '',
      nombreNuevo: primeraParte(exp.caratula),
      otroCliente: '',
    });
  };

  const clienteElegido = () => {
    if (form.modo === 'existente') return clientes.find((c) => c.id === form.clienteId) || null;
    if (form.modo === 'otro') return clientes.find((c) => c.id === form.otroCliente) || null;
    return null;
  };

  const guardar = async () => {
    setMensaje('');
    if (!form.caratula.trim()) { setMensaje('La carátula es obligatoria.'); return; }
    if (!form.modo) { setMensaje('Elegí a qué cliente pertenece, o creá uno nuevo.'); return; }
    if (form.modo === 'nuevo' && !form.nombreNuevo.trim()) { setMensaje('Escribí el nombre del cliente nuevo.'); return; }
    let cliente = clienteElegido();
    if (form.modo !== 'nuevo' && !cliente) { setMensaje('Elegí el cliente.'); return; }

    setGuardando(true);
    try {
      if (form.modo === 'nuevo') {
        const r = await fetch('/api/crear-cliente', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre: form.nombreNuevo.trim(), telefono: '', dni: '', domicilio: '' }),
        });
        const d = await r.json();
        if (!d.success) throw new Error(d.error || 'No se pudo crear el cliente');
        cliente = { id: String(d.id), nombre: form.nombreNuevo.trim(), telefono: '', compartidos: '' };
        setClientes((prev) => [...prev, cliente]);
      }
      const r2 = await fetch('/api/agregar-expediente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clienteId: cliente.id,
          nombre: cliente.nombre,
          telefono: cliente.telefono || '',
          numeroSAC: editando.numeroSAC,
          caratula: form.caratula.trim(),
          fuero: form.fuero.trim(),
          juzgado: form.juzgado.trim(),
          usuariosCompartidos: cliente.compartidos || '',
        }),
      });
      const d2 = await r2.json();
      if (!d2.success) throw new Error(d2.error || 'No se pudo agregar el expediente');
      setAgregados((prev) => ({ ...prev, [editando.numeroSAC]: { clienteId: cliente.id, nombre: cliente.nombre } }));
      setEditando(null);
    } catch (e) {
      setMensaje(`❌ ${e.message}`);
    } finally {
      setGuardando(false);
    }
  };

  const pendientes = filtrados.filter((e) => !agregados[e.numeroSAC]).length;

  return (
    <div className="container lx-page">
      <div className="exp-breadcrumb">
        <button type="button" className="exp-breadcrumb-link" onClick={() => router.push('/sac-sync')}>SAC</button>
        <span className="exp-breadcrumb-sep">/</span>
        <span>No cargados</span>
      </div>
      <div className="lx-page-head" style={{ marginTop: 0 }}>
        <div>
          <h1>
            Expedientes del SAC no cargados
            {!cargando && !error && <span className="lx-tab-count">{expedientes.length - Object.keys(agregados).length}</span>}
          </h1>
          <p>Expedientes con novedades o cédulas recientes en el SAC que todavía no están en LexHub</p>
        </div>
        <button className="button button-secondary button-sm" onClick={cargar} disabled={cargando}>
          <RefreshCw size={15} className={cargando ? 'lx-spin' : ''} /> Actualizar
        </button>
      </div>

      {cargando ? (
        <div className="lx-empty"><RefreshCw size={16} className="lx-spin" /> Consultando el SAC…</div>
      ) : error ? (
        <div className="alert alert-urgent">{error}</div>
      ) : expedientes.length === 0 ? (
        <div className="lx-empty">Todos los expedientes que informa el SAC ya están en LexHub.</div>
      ) : (
        <>
          <div className="lx-toolbar">
            <div className="lx-search">
              <Search size={16} />
              <input type="text" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por número, carátula o juzgado" />
            </div>
            {busqueda && <span className="lx-result-count" style={{ margin: 0 }}>{pendientes} sin cargar</span>}
          </div>
          <div className="lx-table-wrap">
            <table className="lx-table cli-mov">
              <thead>
                <tr>
                  <th style={{ width: '110px' }}>N.º SAC</th>
                  <th>Carátula</th>
                  <th style={{ width: '240px' }}>Juzgado</th>
                  <th style={{ width: '150px' }} aria-label="Acción" />
                </tr>
              </thead>
              <tbody>
                {filtrados.map((e) => {
                  const ok = agregados[e.numeroSAC];
                  return (
                    <tr key={e.numeroSAC}>
                      <td className="lx-cell-num">{e.numeroSAC}</td>
                      <td>
                        <div className="lx-cell-strong lx-cell-clamp">{e.caratula || 'Sin carátula'}</div>
                        {e.tieneCedula && <div className="lx-cell-sub">Tiene una cédula reciente</div>}
                      </td>
                      <td className="lx-cell-muted">{e.juzgado || '—'}</td>
                      <td style={{ textAlign: 'right' }}>
                        {ok ? (
                          <button className="button button-secondary button-sm" onClick={() => router.push(`/expediente/${encodeURIComponent(e.numeroSAC)}`)}>
                            <Check size={15} style={{ color: '#079455' }} /> Abrir
                          </button>
                        ) : (
                          <button className="button button-sm" onClick={() => abrir(e)}>
                            <FolderPlus size={15} /> Agregar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="dash-hint" style={{ marginTop: '12px' }}>
            El SAC solo deja ver acá los expedientes con novedades o cédulas recientes. Uno sin movimientos recientes se agrega desde la ficha del cliente.
          </p>
        </>
      )}

      {editando && form && (
        <div className="lx-modal-overlay" onClick={() => !guardando && setEditando(null)}>
          <div className="lx-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lx-modal-head">
              <h2>Agregar expediente {editando.numeroSAC}</h2>
              <button type="button" className="lx-icon-btn" onClick={() => setEditando(null)} aria-label="Cerrar"><X size={18} /></button>
            </div>

            <div className="lx-modal-stack" style={{ marginTop: 0 }}>
              <div><label>Carátula</label><textarea className="textarea-sm" value={form.caratula} onChange={(e) => setForm({ ...form, caratula: e.target.value })} /></div>
            </div>
            <div className="lx-modal-grid" style={{ marginTop: '14px' }}>
              <div><label>Juzgado</label><input type="text" value={form.juzgado} onChange={(e) => setForm({ ...form, juzgado: e.target.value })} /></div>
              <div><label>Fuero</label><input type="text" value={form.fuero} onChange={(e) => setForm({ ...form, fuero: e.target.value })} placeholder="Ej: Familia" /></div>
            </div>

            <div className="imp-clientes">
              <label>¿De qué cliente es?</label>
              {editando.sugeridos.length > 0 && (
                <div className="imp-hint">Encontré {editando.sugeridos.length === 1 ? 'un cliente con nombre parecido' : 'clientes con nombres parecidos'} a la carátula. Confirmá cuál es, o elegí otra opción.</div>
              )}
              {editando.sugeridos.map((c) => (
                <label key={c.id} className={`imp-opcion${form.modo === 'existente' && form.clienteId === c.id ? ' is-active' : ''}`}>
                  <input type="radio" name="cliente" checked={form.modo === 'existente' && form.clienteId === c.id} onChange={() => setForm({ ...form, modo: 'existente', clienteId: c.id })} />
                  <span className="imp-opcion-nombre">{c.nombre}</span>
                  {c.dni && <span className="lx-chip">DNI {c.dni}</span>}
                  <span className="imp-motivo">{c.motivo}</span>
                </label>
              ))}
              <label className={`imp-opcion${form.modo === 'otro' ? ' is-active' : ''}`}>
                <input type="radio" name="cliente" checked={form.modo === 'otro'} onChange={() => setForm({ ...form, modo: 'otro' })} />
                <span className="imp-opcion-nombre">Otro cliente existente</span>
                {form.modo === 'otro' && (
                  <select value={form.otroCliente} onChange={(e) => setForm({ ...form, otroCliente: e.target.value })} style={{ marginLeft: 'auto', maxWidth: '280px' }}>
                    <option value="">Elegí…</option>
                    {[...clientes].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                )}
              </label>
              <label className={`imp-opcion${form.modo === 'nuevo' ? ' is-active' : ''}`}>
                <input type="radio" name="cliente" checked={form.modo === 'nuevo'} onChange={() => setForm({ ...form, modo: 'nuevo' })} />
                <span className="imp-opcion-nombre"><UserPlus size={14} /> Cliente nuevo</span>
                {form.modo === 'nuevo' && (
                  <input type="text" value={form.nombreNuevo} onChange={(e) => setForm({ ...form, nombreNuevo: e.target.value })} placeholder="Nombre del cliente" style={{ marginLeft: 'auto', maxWidth: '280px' }} />
                )}
              </label>
            </div>

            {mensaje && <div className="alert alert-urgent" style={{ marginTop: '14px', marginBottom: 0 }}>{mensaje}</div>}

            <div className="lx-modal-actions">
              <span className="dash-hint">Después podés traer sus movimientos con “Sincronizar SAC”.</span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="button button-secondary button-sm" onClick={() => setEditando(null)} disabled={guardando}>Cancelar</button>
                <button type="button" className="button button-sm" onClick={guardar} disabled={guardando}>
                  {guardando ? 'Agregando…' : <>Agregar <ArrowRight size={15} /></>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
