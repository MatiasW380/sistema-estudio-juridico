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

// Localidades del SAC (código que usa "Mis expedientes"), según la lista del
// propio SAC. Córdoba Capital primero; se puede escribir otro código a mano.
const LOCALIDADES = [
  { codigo: '01001', nombre: 'Córdoba Capital' },
  { codigo: '01003', nombre: 'Alta Gracia' },
  { codigo: '05002', nombre: 'Arroyito' },
  { codigo: '03001', nombre: 'Bell Ville' },
  { codigo: '01002', nombre: 'Carlos Paz' },
  { codigo: '03003', nombre: 'Corral De Bustos' },
  { codigo: '07002', nombre: 'Cosquín' },
  { codigo: '07001', nombre: 'Cruz Del Eje' },
  { codigo: '06002', nombre: 'Cura Brochero' },
  { codigo: '09001', nombre: 'Deán Funes' },
  { codigo: '02003', nombre: 'Huinca Renancó' },
  { codigo: '01005', nombre: 'Jesús María' },
  { codigo: '02002', nombre: 'La Carlota' },
  { codigo: '08001', nombre: 'Laboulaye' },
  { codigo: '05004', nombre: 'Las Varillas' },
  { codigo: '03002', nombre: 'Marcos Juárez' },
  { codigo: '05003', nombre: 'Morteros' },
  { codigo: '04002', nombre: 'Oliva' },
  { codigo: '02001', nombre: 'Río Cuarto' },
  { codigo: '01004', nombre: 'Río Segundo' },
  { codigo: '10001', nombre: 'Río Tercero' },
  { codigo: '05001', nombre: 'San Francisco' },
  { codigo: '06001', nombre: 'Villa Dolores' },
  { codigo: '04001', nombre: 'Villa María' },
];
const leerLS = (k, def) => { try { return window.localStorage.getItem(k) ?? def; } catch { return def; } };
const guardarLS = (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* sin storage */ } };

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
  const [fuente, setFuente] = useState('novedades'); // 'novedades' | 'localidad'
  const [codigoLocalidad, setCodigoLocalidad] = useState('01001');
  const [codigoOtro, setCodigoOtro] = useState('');
  const [progreso, setProgreso] = useState(null); // { revisados, terminado }
  const [filtroEstado, setFiltroEstado] = useState('');

  const pedir = async (cuerpo) => {
    const r = await fetch('/api/sac/expedientes-no-cargados', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: usuarioEmail, ...cuerpo }),
    });
    const texto = await r.text();
    let d;
    try { d = JSON.parse(texto); } catch { throw new Error(`el servidor no respondió a tiempo (status ${r.status})`); }
    if (!d.success) throw new Error(d.mensaje || 'No se pudo consultar el SAC');
    return d;
  };

  const cargar = async (fuenteElegida = fuente, codigoElegido = codigoLocalidad === 'otro' ? codigoOtro.trim() : codigoLocalidad) => {
    setCargando(true);
    setError('');
    setExpedientes([]);
    setProgreso(null);
    try {
      if (fuenteElegida !== 'localidad') {
        const d = await pedir({});
        setExpedientes(d.expedientes || []);
        setClientes(d.clientes || []);
        return;
      }
      if (!codigoElegido) throw new Error('Escribí el código de la localidad.');
      // "Mis expedientes" viene en páginas: se piden en tandas hasta traer todas
      let pagina = 0;
      let revisados = 0;
      const acumulados = new Map();
      for (let vuelta = 0; vuelta < 40 && pagina !== null; vuelta += 1) {
        const d = await pedir({ codigoLocalidad: codigoElegido, desdePagina: pagina });
        (d.expedientes || []).forEach((e) => acumulados.set(e.numeroSAC, e));
        revisados += d.revisados || 0;
        pagina = d.siguientePagina;
        setClientes(d.clientes || []);
        setExpedientes([...acumulados.values()].sort((x, y) => Number(y.numeroSAC) - Number(x.numeroSAC)));
        setProgreso({ revisados, terminado: pagina === null });
        setCargando(false); // se muestra lo que ya llegó mientras sigue buscando
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  };

  const cambiarFuente = (f) => {
    setFuente(f);
    guardarLS('lexhub_importar_fuente', f);
    cargar(f);
  };
  const buscarLocalidad = () => {
    const codigo = codigoLocalidad === 'otro' ? codigoOtro.trim() : codigoLocalidad;
    guardarLS('lexhub_importar_localidad', codigo);
    cargar('localidad', codigo);
  };

  useEffect(() => {
    const f = leerLS('lexhub_importar_fuente', 'novedades');
    const loc = leerLS('lexhub_importar_localidad', '01001');
    const conocida = LOCALIDADES.some((l) => l.codigo === loc);
    setFuente(f);
    setCodigoLocalidad(conocida ? loc : 'otro');
    if (!conocida) setCodigoOtro(loc);
    cargar(f, loc);
  }, []);

  const filtrados = useMemo(() => {
    const q = normalizar(busqueda.trim());
    return expedientes.filter((e) =>
      (!q || normalizar(`${e.numeroSAC} ${e.caratula} ${e.juzgado}`).includes(q))
      && (!filtroEstado || (e.estado || '').toUpperCase() === filtroEstado));
  }, [expedientes, busqueda, filtroEstado]);
  const estados = useMemo(() => [...new Set(expedientes.map((e) => (e.estado || '').toUpperCase()).filter(Boolean))].sort(), [expedientes]);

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
          <p>
            {fuente === 'localidad'
              ? 'Todos tus expedientes de la localidad elegida que todavía no están en LexHub'
              : 'Expedientes con novedades o cédulas recientes en el SAC que todavía no están en LexHub'}
          </p>
        </div>
        <button className="button button-secondary button-sm" onClick={() => cargar()} disabled={cargando || (progreso && !progreso.terminado)}>
          <RefreshCw size={15} className={cargando ? 'lx-spin' : ''} /> Actualizar
        </button>
      </div>

      <div className="lx-toolbar">
        <div className="lx-segmented" role="tablist">
          <button type="button" className={`lx-segment${fuente === 'novedades' ? ' is-active' : ''}`} onClick={() => cambiarFuente('novedades')}>
            Con novedades recientes
          </button>
          <button type="button" className={`lx-segment${fuente === 'localidad' ? ' is-active' : ''}`} onClick={() => cambiarFuente('localidad')}>
            Todos por localidad
          </button>
        </div>
        {fuente === 'localidad' && (
          <>
            <select className="lx-filter" value={codigoLocalidad} onChange={(e) => setCodigoLocalidad(e.target.value)}>
              {LOCALIDADES.map((l) => <option key={l.codigo} value={l.codigo}>{l.nombre}</option>)}
              <option value="otro">Otra localidad (código)…</option>
            </select>
            {codigoLocalidad === 'otro' && (
              <input type="text" value={codigoOtro} onChange={(e) => setCodigoOtro(e.target.value)} placeholder="Código, ej. 01001" style={{ width: '150px', height: '36px' }} />
            )}
            <button className="button button-sm" onClick={buscarLocalidad} disabled={cargando || (progreso && !progreso.terminado)}>
              <Search size={15} /> Buscar
            </button>
          </>
        )}
      </div>

      {progreso && (
        <div className="lx-result-count" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {!progreso.terminado && <RefreshCw size={14} className="lx-spin" />}
          {progreso.terminado
            ? `Se revisaron ${progreso.revisados} expedientes del SAC: ${expedientes.length} no están en LexHub.`
            : `Revisando el SAC… ${progreso.revisados} expedientes vistos, ${expedientes.length} sin cargar hasta ahora.`}
        </div>
      )}

      {cargando ? (
        <div className="lx-empty"><RefreshCw size={16} className="lx-spin" /> Consultando el SAC…</div>
      ) : error ? (
        <div className="alert alert-urgent">{error}</div>
      ) : expedientes.length === 0 && progreso && !progreso.terminado ? (
        <div className="lx-empty"><RefreshCw size={16} className="lx-spin" /> Revisando tus expedientes en el SAC…</div>
      ) : expedientes.length === 0 ? (
        <div className="lx-empty">Todos los expedientes que informa el SAC ya están en LexHub.</div>
      ) : (
        <>
          <div className="lx-toolbar">
            <div className="lx-search">
              <Search size={16} />
              <input type="text" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por número, carátula o juzgado" />
            </div>
            {estados.length > 1 && (
              <select className="lx-filter" value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)}>
                <option value="">Todos los estados</option>
                {estados.map((x) => <option key={x} value={x}>{x.charAt(0) + x.slice(1).toLowerCase()}</option>)}
              </select>
            )}
            {(busqueda || filtroEstado) && <span className="lx-result-count" style={{ margin: 0 }}>{pendientes} sin cargar</span>}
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
                        {(e.estado || e.tieneCedula) && (
                          <div className="lx-cell-sub">
                            {e.estado && <span className={`badge ${e.estado.toUpperCase() === 'ACTIVO' ? 'badge-success' : 'badge-neutral'}`} style={{ marginRight: 6 }}>{e.estado.charAt(0) + e.estado.slice(1).toLowerCase()}</span>}
                            {e.tieneCedula && 'Tiene una cédula reciente'}
                          </div>
                        )}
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
            {fuente === 'localidad'
              ? 'Se muestran los expedientes de la localidad elegida que no están en LexHub, del más nuevo al más viejo.'
              : 'Acá aparecen solo los expedientes con novedades o cédulas recientes. Para ver todos, elegí “Todos por localidad”.'}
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
