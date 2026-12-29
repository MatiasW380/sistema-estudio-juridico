// pages/expediente/[sac].js
// Página de detalle de un expediente con actuaciones, plazos y herramientas IA

import { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/router';
import { getActuaciones, getClientes, getPerfilUsuario, formatearFechaArgentina, parsearFechaArgentina } from '../../lib/googleSheets';
import { clasificarActuacion, CATEGORIAS, OPCIONES_PRESENTANTE } from '../../lib/actuaciones';
import EditorTexto from '../../components/EditorTexto';
import CalculadoraPlazo from '../../components/CalculadoraPlazo';
import DiasInhabilesModal from '../../components/DiasInhabilesModal';
import { detectarPlazos, calcularVencimiento, aISODesdeTexto, aISO, isoADDMM } from '../../lib/diasHabiles';
import {
  ArrowLeft, ArrowDownUp, CalendarPlus, ChevronDown, FileDown, FileText, Paperclip, Pencil,
  Plus, RefreshCw, Share2, Sparkles, Star, Trash2, X,
} from 'lucide-react';

// Helper para obtener la fecha de hoy en formato YYYY-MM-DD (para inputs type=date) sin desfase UTC
const getFechaHoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Helper para comparar fechas devolviendo un objeto Date local sin desfase UTC
const getFechaObj = (fechaStr) => {
  if (!fechaStr) return new Date(0);
  const isoStr = parsearFechaArgentina(fechaStr); // Devuelve YYYY-MM-DD
  if (typeof isoStr !== 'string' || !isoStr.includes('-')) return new Date(0);
  const partes = isoStr.split('-');
  if (partes.length === 3) {
    // new Date(año, mes, dia) respeta la hora local y evita el desfase UTC
    return new Date(parseInt(partes[0]), parseInt(partes[1]) - 1, parseInt(partes[2]));
  }
  return new Date(0);
};

function parseUserFromCookie(rawCookie = '') {
  const userCookie = rawCookie
    .split(';')
    .find((c) => c.trim().startsWith('user='));

  if (!userCookie) return null;

  try {
    const value = decodeURIComponent(userCookie.split('=').slice(1).join('='));
    const data = JSON.parse(value);
    return data?.email ? data : null;
  } catch {
    return null;
  }
}

export async function getServerSideProps(context) {
  const { sac } = context.params;
  const userData = parseUserFromCookie(context.req.headers.cookie || '');

  if (!userData?.email) {
    return {
      redirect: {
        destination: '/login',
        permanent: false,
      },
    };
  }

  try {
    const clientes = await getClientes(userData.email);
    let expediente = null;
    let cliente = null;

    for (const c of clientes) {
      const exp = c.expedientes?.find(e => e.Numero_SAC === sac);
      if (exp) {
        expediente = {
          ...exp,
          Usuarios_Compartidos: exp.Usuarios_Compartidos || '',
        };
        cliente = c;
        break;
      }
    }

    if (!expediente) {
      return { notFound: true };
    }

    const actuaciones = await getActuaciones(sac);

    let nombreUsuario = '';
    try {
      const perfil = await getPerfilUsuario(userData.email);
      nombreUsuario = perfil?.nombre || '';
    } catch {
      // sin nombre: las actuaciones propias del SAC no se podrán distinguir
    }

    return {
      props: {
        sac,
        nombreUsuario,
        expediente,
        cliente: {
          ID_Cliente: cliente.ID_Cliente,
          Nombre_Cliente: cliente.Nombre_Cliente,
        },
        actuaciones: actuaciones || [],
      },
    };
  } catch (error) {
    console.error('Error al cargar expediente:', error);
    return { notFound: true };
  }
}

// Componente PlazoCard
const PlazoCard = ({ plazo, onClick, vencido, completado }) => {
  const getColor = () => {
    if (completado) return '#38a169';
    if (vencido) return '#e53e3e';
    const hoy = new Date();
    const fechaPlazo = getFechaObj(plazo.Fecha);
    const diff = Math.ceil((fechaPlazo - hoy) / (1000 * 60 * 60 * 24));
    if (diff <= 3) return '#ed8936';
    return '#3182ce';
  };

  return (
    <div
      style={{
        border: `1px solid ${getColor()}`,
        borderRadius: '8px',
        padding: '15px',
        marginBottom: '10px',
        backgroundColor: vencido ? '#fff5f5' : completado ? '#f0fff4' : '#f7fafc',
        cursor: 'pointer',
        transition: 'all 0.2s'
      }}
      onClick={onClick}
      onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#edf2f7'}
      onMouseLeave={(e) => e.currentTarget.style.backgroundColor = vencido ? '#fff5f5' : completado ? '#f0fff4' : '#f7fafc'}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <strong>{plazo.Titulo || 'Sin título'}</strong>
          <span style={{ marginLeft: '10px', color: '#4a5568' }}>
            {plazo.Tipo || 'Otro'}
          </span>
          {plazo.Estado === 'Completado' && (
            <span style={{ marginLeft: '10px', backgroundColor: '#38a169', color: 'white', padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem' }}>
              Completado
            </span>
          )}
          {vencido && (
            <span style={{ marginLeft: '10px', backgroundColor: '#e53e3e', color: 'white', padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem' }}>
              Vencido
            </span>
          )}
        </div>
        <span style={{ color: '#4a5568' }}>
          {formatearFechaArgentina(plazo.Fecha)} {plazo.Hora ? `- ${plazo.Hora}` : ''}
        </span>
      </div>
      {plazo.Descripcion && (
        <div style={{ marginTop: '8px', color: '#4a5568', fontSize: '0.9rem' }}>
          {plazo.Descripcion}
        </div>
      )}
    </div>
  );
};

export default function ExpedientePage({ sac, nombreUsuario, expediente, cliente, actuaciones: actuacionesIniciales }) {
  const [actuaciones, setActuaciones] = useState(actuacionesIniciales || []);
  const [activeTab, setActiveTab] = useState('actuaciones');
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [expandidos, setExpandidos] = useState({});
  const [editando, setEditando] = useState(null);
  const [sessionEmail, setSessionEmail] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [cargando, setCargando] = useState(false);
  const router = useRouter();

  // Estados para IA
  const [soloImportantes, setSoloImportantes] = useState(false);
  const [masViejasPrimero, setMasViejasPrimero] = useState(false);
  const [busquedaAct, setBusquedaAct] = useState('');
  const [diasInhabiles, setDiasInhabiles] = useState([]);
  const [mostrarInhabiles, setMostrarInhabiles] = useState(false);
  const [sugDescartadas, setSugDescartadas] = useState([]);
  const [mostrarMenuPDF, setMostrarMenuPDF] = useState(false);
  const [sincronizandoSAC, setSincronizandoSAC] = useState(false);
  const [generandoPDF, setGenerandoPDF] = useState(false);
  const [mostrarMenuIA, setMostrarMenuIA] = useState(false);
  const [mostrarIA, setMostrarIA] = useState(false);
  const [accionIA, setAccionIA] = useState('');
  const [resultadoIA, setResultadoIA] = useState('');
  const [editandoIA, setEditandoIA] = useState(false);
  const [cargandoIA, setCargandoIA] = useState(false);
  const [mensajeIA, setMensajeIA] = useState(''); // aviso de éxito/error de IA, visible siempre (no depende de qué pestaña esté abierta)
  const abortControllerRef = useRef(null);
  const [editorIA, setEditorIA] = useState('');
  const [mostrarRedactar, setMostrarRedactar] = useState(false);
  const [tipoEscrito, setTipoEscrito] = useState('Contesta traslado');
  const [instruccionesEscrito, setInstruccionesEscrito] = useState('');
  const [descargandoWord, setDescargandoWord] = useState(false);
  const [sentencias, setSentencias] = useState([]);
  const [mostrarSeleccionSentencia, setMostrarSeleccionSentencia] = useState(false);
  const [guardarAnalisis, setGuardarAnalisis] = useState(false);

  // Estados para compartir
  const [mostrarModalCompartir, setMostrarModalCompartir] = useState(false);
  const [emailCompartir, setEmailCompartir] = useState('');
  const [mensajeCompartir, setMensajeCompartir] = useState('');

  // Estados para plazos
  const [plazos, setPlazos] = useState([]);
  const [cargandoPlazos, setCargandoPlazos] = useState(false);
  const [mostrarModalEditarPlazo, setMostrarModalEditarPlazo] = useState(false);
  const [plazoSeleccionado, setPlazoSeleccionado] = useState(null);
  const [comentarios, setComentarios] = useState([]);
  const [cargandoComentarios, setCargandoComentarios] = useState(false);
  const [nuevoComentario, setNuevoComentario] = useState('');
  const [cargandoGuardarComentario, setCargandoGuardarComentario] = useState(false);

  // Filtrar plazos usando la función segura sin desfase
  const plazosPendientes = plazos.filter(p => p.Estado !== 'Completado' && getFechaObj(p.Fecha) >= new Date());
  const plazosVencidos = plazos.filter(p => p.Estado !== 'Completado' && getFechaObj(p.Fecha) < new Date());
  const plazosCompletados = plazos.filter(p => p.Estado === 'Completado');

  // Obtener el email de la sesión
  useEffect(() => {
    const cookies = document.cookie.split(';').reduce((acc, cookie) => {
      const [key, value] = cookie.trim().split('=');
      acc[key] = value;
      return acc;
    }, {});
    if (cookies.user) {
      try {
        const userData = JSON.parse(decodeURIComponent(cookies.user));
        setSessionEmail(userData.email || '');
      } catch (e) {}
    }
  }, []);

  // Recargar actuaciones cuando cambia el SAC
  useEffect(() => {
    const cargarActuaciones = async () => {
      try {
        const response = await fetch(`/api/actuaciones?numeroSAC=${sac}`);
        const data = await response.json();
        if (data.actuaciones) {
          setActuaciones(data.actuaciones);
        }
      } catch (error) {
        console.error('Error al recargar actuaciones:', error);
      }
    };
    cargarActuaciones();
  }, [sac]);

  // Cargar plazos al entrar (sirven también para no repetir sugerencias)
  useEffect(() => {
    cargarPlazos();
  }, [activeTab, sac]);

  // Días inhábiles extra y sugerencias descartadas
  useEffect(() => {
    fetch('/api/dias-inhabiles').then((r) => r.json()).then((d) => setDiasInhabiles(d.dias || [])).catch(() => {});
    try { setSugDescartadas(JSON.parse(window.localStorage.getItem(`sug_plazos_${sac}`) || '[]')); } catch { setSugDescartadas([]); }
  }, [sac]);

  const descartarSugerencia = (clave) => {
    setSugDescartadas((prev) => {
      const nuevo = [...new Set([...prev, clave])].slice(-300);
      try { window.localStorage.setItem(`sug_plazos_${sac}`, JSON.stringify(nuevo)); } catch { /* sin storage */ }
      return nuevo;
    });
  };

  // Posibles plazos y audiencias detectados en las actuaciones de los últimos 45 días
  const sugerenciasPlazos = useMemo(() => {
    const hoy = aISO(new Date());
    const limite = aISO(new Date(Date.now() - 45 * 86400000));
    const fechasAgendadas = new Set((plazos || []).map((p) => aISODesdeTexto(p.Fecha)).filter(Boolean));
    const lista = [];
    (actuaciones || []).forEach((act) => {
      const fechaAct = aISODesdeTexto(act.Fecha);
      if (!fechaAct || fechaAct < limite) return;
      detectarPlazos(String(act.Contenido || '').replace(/^\[SAC:[^\]]+\]\s*/, ''), fechaAct).forEach((sug) => {
        const vence = sug.tipo === 'Plazo'
          ? calcularVencimiento(fechaAct, sug.dias, { habiles: sug.habiles, extras: diasInhabiles }).fecha
          : sug.fecha;
        if (!vence || vence < hoy) return;
        const clave = `${fechaAct}|${sug.tipo}|${sug.titulo}|${sug.dias || sug.fecha}`;
        if (sugDescartadas.includes(clave) || fechasAgendadas.has(vence)) return;
        lista.push({ ...sug, clave, fechaAct, vence, tipoAct: act.Tipo || '' });
      });
    });
    return lista.sort((a, b) => a.vence.localeCompare(b.vence));
  }, [actuaciones, plazos, diasInhabiles, sugDescartadas]);

  const agregarPlazoDesdeSugerencia = (sug) => {
    setMensaje('');
    setPlazoSeleccionado({
      ID: `NEW_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      Numero_SAC: sac,
      Tipo: sug.tipo === 'Audiencia' ? 'Audiencia' : 'Plazo',
      Titulo: sug.titulo,
      Descripcion: `Detectado en la actuación del ${isoADDMM(sug.fechaAct)}: "${sug.frase}"${sug.tipo === 'Plazo' ? `\nCalculado desde la fecha del decreto (${isoADDMM(sug.fechaAct)}); ajustá si te notificaron otro día.` : ''}`,
      Fecha: sug.vence,
      Hora: sug.hora || '',
      Estado: 'Pendiente',
      _sugerencia: sug,
    });
    setMostrarModalEditarPlazo(true);
  };

  // Cargar comentarios cuando monta la ficha (para mostrar badge)
  useEffect(() => {
    if (sac) {
      cargarComentarios();
    }
  }, [sac]);

  // Cargar comentarios al entrar a la pestaña
  useEffect(() => {
    if (activeTab === 'comentarios') {
      cargarComentarios();
    }
  }, [activeTab, sac]);

  const volver = () => {
    router.push(`/clientes/${cliente.ID_Cliente}`);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setNuevaActuacion(prev => ({ ...prev, [name]: value }));
  };

  const [nuevaActuacion, setNuevaActuacion] = useState({
    fecha: getFechaHoyISO(), // Sin desfase
    tipo: 'Escrito',
    tipoOtro: '',
    origen: 'Yo',
    contenido: '',
    estado: 'Borrador',
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMensaje('');
    setCargando(true);

    if (!nuevaActuacion.fecha || !nuevaActuacion.contenido.trim()) {
      setMensaje('⚠️ Fecha y Contenido son obligatorios');
      setCargando(false);
      return;
    }

    if (nuevaActuacion.tipo === 'Otro' && !nuevaActuacion.tipoOtro.trim()) {
      setMensaje('⚠️ Especificá el nombre del tipo cuando seleccionás "Otro"');
      setCargando(false);
      return;
    }

    try {
      const datos = {
        numeroSAC: sac,
        fecha: formatearFechaArgentina(nuevaActuacion.fecha), // Enviamos DD/MM/AAAA a la API
        tipo: nuevaActuacion.tipo,
        tipoOtro: nuevaActuacion.tipoOtro,
        origen: nuevaActuacion.origen,
        contenido: nuevaActuacion.contenido,
        presentado: nuevaActuacion.estado === 'Presentado',
        enviado: nuevaActuacion.estado === 'Enviado',
        tienePDF: false,
        idPDFDrive: '',
        esBorrador: nuevaActuacion.estado === 'Borrador',
        creadoPor: sessionEmail || 'sistema',
        compartidoCon: '',
      };

      const response = await fetch('/api/actuaciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datos),
      });

      const resultado = await response.json();

      if (resultado.success) {
        setMensaje('Actuación agregada correctamente');
        setNuevaActuacion({
          fecha: getFechaHoyISO(),
          tipo: 'Escrito',
          tipoOtro: '',
          origen: 'Yo',
          contenido: '',
          estado: 'Borrador',
        });
        setMostrarFormulario(false);
        const reloadResponse = await fetch(`/api/actuaciones?numeroSAC=${sac}`);
        const reloadData = await reloadResponse.json();
        if (reloadData.actuaciones) {
          setActuaciones(reloadData.actuaciones);
        }
      } else {
        setMensaje('Error al agregar la actuación: ' + (resultado.error || 'Error desconocido'));
      }
    } catch (error) {
      console.error('Error en handleSubmit:', error);
      setMensaje('Error: ' + error.message);
    } finally {
      setCargando(false);
    }
  };

  const eliminarExpediente = async () => {
    if (!confirm(`¿Estás seguro de eliminar el expediente ${sac}?`)) {
      return;
    }

    setCargando(true);
    try {
      const response = await fetch(`/api/eliminar?tipo=expediente&sac=${sac}`, {
        method: 'DELETE',
      });
      const data = await response.json();
      
      if (data.success) {
        alert('Expediente eliminado correctamente');
        router.push(`/clientes/${cliente.ID_Cliente}`);
      } else {
        alert(data.error || 'Error al eliminar el expediente');
      }
    } catch (error) {
      console.error('Error al eliminar:', error);
      alert('Error al eliminar el expediente');
    } finally {
      setCargando(false);
    }
  };

  const editarActuacion = async (act, index) => {
    if (editando === index) {
      const contenido = document.getElementById(`edit_contenido_${index}`).value;
      const fecha = document.getElementById(`edit_fecha_${index}`).value; // Viene como YYYY-MM-DD del input
      const tipo = document.getElementById(`edit_tipo_${index}`).value;
      const origen = document.getElementById(`edit_origen_${index}`).value;

      try {
        const response = await fetch('/api/actuaciones', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: act.ID,
            numeroSAC: sac,
            fecha: formatearFechaArgentina(fecha), // Enviamos DD/MM/AAAA
            tipo,
            origen,
            contenido,
            esBorrador: true,
          }),
        });

        const resultado = await response.json();
        if (resultado.success) {
          setEditando(null);
          const reloadResponse = await fetch(`/api/actuaciones?numeroSAC=${sac}`);
          const reloadData = await reloadResponse.json();
          if (reloadData.actuaciones) {
            setActuaciones(reloadData.actuaciones);
          }
        } else {
          alert('Error al editar: ' + (resultado.error || 'Error desconocido'));
        }
      } catch (error) {
        console.error('Error al editar:', error);
        alert('Error al editar la actuación');
      }
    } else {
      setEditando(index);
    }
  };

  const eliminarActuacion = async (act) => {
    if (!confirm(`¿Estás seguro de eliminar esta actuación?`)) {
      return;
    }

    try {
      const response = await fetch(`/api/actuaciones?id=${act.ID}&numeroSAC=${sac}`, {
        method: 'DELETE',
      });

      const resultado = await response.json();
      if (resultado.success) {
        const reloadResponse = await fetch(`/api/actuaciones?numeroSAC=${sac}`);
        const reloadData = await reloadResponse.json();
        if (reloadData.actuaciones) {
          setActuaciones(reloadData.actuaciones);
        }
      } else {
        alert('Error al eliminar: ' + (resultado.error || 'Error desconocido'));
      }
    } catch (error) {
      console.error('Error al eliminar:', error);
      alert('Error al eliminar la actuación');
    }
  };

  const toggleExpandir = (index) => {
    if (editando !== null) return;
    setExpandidos(prev => ({
      ...prev,
      [index]: !prev[index]
    }));
  };

  // Los movimientos importados del SAC guardan un marcador interno
  // [SAC:idOperacion] al inicio del Contenido para no duplicarlos en
  // futuras sincronizaciones. No tiene por qué verse en pantalla.
  // Fuerza la sincronización de ESTE expediente con el SAC (por número de SAC)
  const sincronizarConSAC = async () => {
    setSincronizandoSAC(true);
    try {
      const response = await fetch('/api/sac/sincronizar-expediente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: sessionEmail, numeroSAC: sac }),
      });
      const texto = await response.text();
      let data;
      try {
        data = JSON.parse(texto);
      } catch {
        throw new Error(`el servidor no respondió a tiempo (status ${response.status})`);
      }
      setMensajeIA((data.success ? '✅ ' : '⚠️ ') + (data.mensaje || 'Listo'));
      if (data.success && data.juzgadoActualizado) router.replace(router.asPath);
      if (data.success && data.agregados > 0) {
        const recarga = await fetch(`/api/actuaciones?numeroSAC=${sac}`);
        const recargaData = await recarga.json();
        if (recargaData.actuaciones) setActuaciones(recargaData.actuaciones);
      }
    } catch (error) {
      setMensajeIA('❌ No se pudo sincronizar con el SAC: ' + error.message);
    } finally {
      setSincronizandoSAC(false);
    }
  };

  // Descarga el PDF del expediente (completo o solo con las importantes)
  const exportarPDF = async (soloImp) => {
    setMostrarMenuPDF(false);
    setGenerandoPDF(true);
    try {
      const url = `/api/exportar-pdf?numeroSAC=${encodeURIComponent(sac)}&email=${encodeURIComponent(sessionEmail)}${soloImp ? '&soloImportantes=1' : ''}`;
      const response = await fetch(url);
      if (!response.ok) {
        let detalle = '';
        try { detalle = (await response.json()).error; } catch { /* sin detalle */ }
        throw new Error(detalle || `error ${response.status}`);
      }
      const blob = await response.blob();
      const enlace = document.createElement('a');
      enlace.href = URL.createObjectURL(blob);
      enlace.download = `expediente_${sac}${soloImp ? '_importantes' : ''}.pdf`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(enlace.href), 5000);
    } catch (error) {
      setMensajeIA('❌ No se pudo generar el PDF: ' + error.message);
    } finally {
      setGenerandoPDF(false);
    }
  };

  // Marca/desmarca una actuación como importante (actualiza al instante y
  // revierte si falla el guardado).
  const toggleImportante = async (act) => {
    const nuevo = act.Importante === 'SI' ? '' : 'SI';
    const aplicar = (valor) =>
      setActuaciones((prev) => prev.map((a) => (a.ID === act.ID && a.Numero_SAC === act.Numero_SAC ? { ...a, Importante: valor } : a)));
    aplicar(nuevo);
    try {
      const response = await fetch('/api/actuaciones-importante', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: act.ID, numeroSAC: sac, importante: nuevo === 'SI' }),
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'No se pudo guardar');
    } catch (error) {
      aplicar(act.Importante || '');
      setMensajeIA('❌ No se pudo marcar como importante: ' + error.message);
    }
  };

  // Corrige a mano quién presentó la actuación (solo cambia lo que muestra LexHub).
  const cambiarPresentante = async (act, valor) => {
    const anterior = act.Categoria_Manual || '';
    const aplicar = (v) =>
      setActuaciones((prev) => prev.map((a) => (a.ID === act.ID && a.Numero_SAC === act.Numero_SAC ? { ...a, Categoria_Manual: v } : a)));
    aplicar(valor);
    try {
      const response = await fetch('/api/actuaciones-importante', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: act.ID, numeroSAC: sac, campo: 'Categoria_Manual', valor }),
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'No se pudo guardar');
    } catch (error) {
      aplicar(anterior);
      setMensajeIA('❌ No se pudo cambiar quién presentó: ' + error.message);
    }
  };

  const limpiarMarcadorSAC = (contenido) => (contenido || '').replace(/^\[SAC:[^\]]+\]\s*/, '');

  const getResumen = (contenido, maxChars = 200) => {
    const limpio = limpiarMarcadorSAC(contenido);
    if (!limpio) return '';
    if (limpio.length <= maxChars) return limpio;
    return limpio.substring(0, maxChars) + '...';
  };

  // ---- Búsqueda por palabra dentro de las actuaciones ----
  const palabrasBusqueda = busquedaAct
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/\s+/).filter((p) => p.length >= 2);

  // Normaliza carácter por carácter para poder ubicar las coincidencias en el texto original
  const indiceNormalizado = (texto) => {
    let norm = '';
    const mapa = [];
    for (let i = 0; i < texto.length; i += 1) {
      const c = texto[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      for (let k = 0; k < c.length; k += 1) { norm += c[k]; mapa.push(i); }
    }
    return { norm, mapa };
  };

  const coincideBusqueda = (act) => {
    if (palabrasBusqueda.length === 0) return true;
    const base = `${act.Tipo || ''} ${act.Fecha || ''} ${act.Origen || ''} ${limpiarMarcadorSAC(act.Contenido) || ''}`
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return palabrasBusqueda.every((p) => base.includes(p));
  };

  // Devuelve el texto con las palabras buscadas resaltadas
  const resaltar = (texto) => {
    if (!texto || palabrasBusqueda.length === 0) return texto;
    const { norm, mapa } = indiceNormalizado(texto);
    const tramos = [];
    palabrasBusqueda.forEach((p) => {
      let desde = 0;
      while (true) {
        const i = norm.indexOf(p, desde);
        if (i === -1) break;
        tramos.push([mapa[i], mapa[i + p.length - 1] + 1]);
        desde = i + p.length;
      }
    });
    if (tramos.length === 0) return texto;
    tramos.sort((a, b) => a[0] - b[0]);
    const unidos = [];
    tramos.forEach((t) => {
      const ult = unidos[unidos.length - 1];
      if (ult && t[0] <= ult[1]) ult[1] = Math.max(ult[1], t[1]); else unidos.push([...t]);
    });
    const partes = [];
    let pos = 0;
    unidos.forEach(([a, b], k) => {
      if (a > pos) partes.push(texto.slice(pos, a));
      partes.push(<mark key={k} className="exp-mark">{texto.slice(a, b)}</mark>);
      pos = b;
    });
    if (pos < texto.length) partes.push(texto.slice(pos));
    return partes;
  };

  // Fragmento del texto alrededor de la primera coincidencia
  const fragmentoBusqueda = (contenido, ancho = 220) => {
    const limpio = limpiarMarcadorSAC(contenido) || '';
    if (palabrasBusqueda.length === 0) return null;
    const { norm, mapa } = indiceNormalizado(limpio);
    let primera = -1;
    palabrasBusqueda.forEach((p) => {
      const i = norm.indexOf(p);
      if (i !== -1 && (primera === -1 || i < primera)) primera = i;
    });
    if (primera === -1) return null;
    const centro = mapa[primera];
    const ini = Math.max(0, centro - Math.floor(ancho / 3));
    const fin = Math.min(limpio.length, ini + ancho);
    return `${ini > 0 ? '…' : ''}${limpio.slice(ini, fin)}${fin < limpio.length ? '…' : ''}`;
  };

  const getTipoColor = (tipo) => {
    const colores = {
      'Escrito': '#3182ce',
      'Decreto': '#805ad5',
      'Pericia': '#38a169',
      'Proveído': '#ed8936',
      'Apertura': '#4a5568',
      'Sentencia': '#e53e3e',
      'Resolución': '#d69e2e',
      'Fijación de Audiencia': '#9f7aea',
      'Admisión de la Demanda': '#38a169',
      'Decreto de Autos': '#2b6cb0',
      'Admisión de Apelación': '#dd6b20',
      'Cédula de Notificación': '#9f7aea',
      'Demanda': '#38a169',
      'Dictamen': '#d69e2e',
      'Análisis': '#805ad5',
      'Otro': '#718096',
    };
    return colores[tipo] || '#718096';
  };

  const getOrigenColor = (origen) => {
    const colores = {
      'Yo': '#3182ce',
      'Tribunal': '#e53e3e',
      'Otra Parte': '#ed8936',
      'Perito': '#9f7aea',
      'Respuesta a Oficio': '#38a169',
      'Equipo Técnico': '#805ad5',
      'Representante Complementario': '#2b6cb0',
    };
    return colores[origen] || '#4a5568';
  };

  const toggleFormulario = () => {
    setMostrarFormulario(!mostrarFormulario);
    setMensaje('');
  };

  const tiposActuacion = [
    'Escrito',
    'Decreto',
    'Pericia',
    'Proveído',
    'Apertura',
    'Sentencia',
    'Resolución',
    'Fijación de Audiencia',
    'Admisión de la Demanda',
    'Decreto de Autos',
    'Admisión de Apelación',
    'Cédula de Notificación',
    'Demanda',
    'Dictamen',
    'Análisis',
    'Otro'
  ];

  const origenes = [
    'Yo',
    'Tribunal',
    'Otra Parte',
    'Perito',
    'Respuesta a Oficio',
    'Equipo Técnico',
    'Representante Complementario'
  ];

  const puedeEditar = (act) => {
    if (act.Tipo === 'Apertura') return true;
    return act.Es_Borrador === 'SI' && act.Creado_Por === sessionEmail;
  };

  // ==========================================
  // FUNCIONES DE IA
  // ==========================================

  const ejecutarIA = async (accion, extras = null) => {
    console.log('🔍 ejecutarIA llamado con accion:', accion);
    if (accion === 'redactar-escrito' && !extras) {
      setMostrarRedactar(true);
      return;
    }
    setCargandoIA(true);
    setMensajeIA('');
    setResultadoIA('');
    setEditandoIA(false);
    setAccionIA(accion);
    setGuardarAnalisis(false);
    setMostrarSeleccionSentencia(false);

    try {
      if (accion === 'analizar-sentencia') {
        const sentenciasEncontradas = actuaciones.filter(a => 
          a.Tipo === 'Sentencia' || a.Tipo === 'Resolución'
        );

        if (sentenciasEncontradas.length === 0) {
          setMensajeIA('⚠️ No hay sentencias o resoluciones en este expediente.');
          setCargandoIA(false);
          return;
        }

        if (sentenciasEncontradas.length === 1) {
          await ejecutarAnalisisSentencia(sentenciasEncontradas[0].Contenido);
          return;
        }

        setSentencias(sentenciasEncontradas);
        setMostrarSeleccionSentencia(true);
        setCargandoIA(false);
        return;
      }

      if (accion === 'analizar-contraparte') {
        // No filtramos por Tipo: el SAC no etiqueta de forma confiable
        // quién presentó cada escrito, así que dejamos que el abogado
        // elija cuál analizar entre los que tienen texto real.
        const escritosConTexto = actuaciones.filter(a => (a.Contenido || '').trim().length > 50);

        if (escritosConTexto.length === 0) {
          setMensajeIA('⚠️ No hay escritos con texto en este expediente.');
          setCargandoIA(false);
          return;
        }

        setSentencias(escritosConTexto);
        setMostrarSeleccionSentencia(true);
        setCargandoIA(false);
        return;
      }

      const body = {
        accion,
        numeroSAC: sac,
        usuario: sessionEmail,
        nombreCliente: cliente?.Nombre_Cliente || '',
        soloImportantes,
        ...(extras || {}),
      };

      console.log('📤 Enviando a /api/ia:', { accion, numeroSAC: sac, nombreCliente: cliente?.Nombre_Cliente });

      abortControllerRef.current = new AbortController();
      const response = await fetch('/api/ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abortControllerRef.current.signal,
      });

      const textoResp = await response.text();
      let data;
      try {
        data = JSON.parse(textoResp);
      } catch {
        throw new Error(`El servidor no devolvió JSON (status ${response.status}): ${textoResp.slice(0, 300)}`);
      }
      console.log('📥 Respuesta data:', data);

      if (data.success) {
        setResultadoIA(data.resultado);
        setEditorIA(data.resultado);
        setEditandoIA(true);
        setMostrarIA(true);
        setMensajeIA(`${accion} completado correctamente`);
      } else {
        let errorMsg = data.error || 'Error desconocido';
        
        if (response.status === 429) {
          errorMsg = '⚠️ Límite de uso de Gemini alcanzado. Esperá 24 horas o verificá tu API Key.';
        } else if (response.status === 403) {
          errorMsg = '⚠️ API Key inválida o sin permisos. Verificá tu clave en Google AI Studio.';
        }
        
        console.error('Error en IA:', errorMsg);
        setMensajeIA('Error en IA: ' + errorMsg);
      }
      setCargandoIA(false);
    } catch (error) {
      if (error.name === 'AbortError') {
        console.log('📌 Cancelado');
        setMensajeIA('');
        setCargandoIA(false);
        return;
      }
      console.error('Error en ejecutarIA:', error);
      setMensajeIA('Error: ' + error.message);
      setCargandoIA(false);
    }
  };

  const ejecutarAnalisisSentencia = async (textoSentencia) => {
    setCargandoIA(true);
    setMensajeIA('');

    try {
      const body = {
        accion: 'analizar-sentencia',
        numeroSAC: sac,
        texto: textoSentencia,
        usuario: sessionEmail,
        soloImportantes,
      };

      console.log('📤 Enviando a /api/ia (análisis de sentencia)...');

      abortControllerRef.current = new AbortController();
      const response = await fetch('/api/ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abortControllerRef.current.signal,
      });

      const textoResp = await response.text();
      let data;
      try {
        data = JSON.parse(textoResp);
      } catch {
        throw new Error(`El servidor no devolvió JSON (status ${response.status}): ${textoResp.slice(0, 300)}`);
      }
      console.log('📥 Respuesta data:', data);

      if (data.success) {
        setResultadoIA(data.resultado);
        setEditorIA(data.resultado);
        setEditandoIA(true);
        setMostrarIA(true);
        setGuardarAnalisis(true);
        setMensajeIA('Análisis de sentencia completado');
      } else {
        let errorMsg = data.error || 'Error desconocido';
        
        if (response.status === 429) {
          errorMsg = '⚠️ Límite de uso de Gemini alcanzado. Esperá 24 horas o verificá tu API Key.';
        }
        
        console.error('Error en IA:', errorMsg);
        setMensajeIA('Error en IA: ' + errorMsg);
      }
      setCargandoIA(false);
    } catch (error) {
      if (error.name === 'AbortError') {
        console.log('📌 Cancelado');
        setMensajeIA('');
        setCargandoIA(false);
        return;
      }
      console.error('Error en ejecutarAnalisisSentencia:', error);
      setMensajeIA('Error: ' + error.message);
      setCargandoIA(false);
    }
  };

  const ejecutarAnalisisContraparte = async (textoEscrito) => {
    setCargandoIA(true);
    setMensajeIA('');

    try {
      const body = {
        accion: 'analizar-contraparte',
        numeroSAC: sac,
        texto: textoEscrito,
        usuario: sessionEmail,
        nombreCliente: cliente?.Nombre_Cliente || '',
        soloImportantes,
      };

      console.log('📤 Enviando a /api/ia (análisis de escrito de la contraparte)...');

      abortControllerRef.current = new AbortController();
      const response = await fetch('/api/ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abortControllerRef.current.signal,
      });

      const textoResp = await response.text();
      let data;
      try {
        data = JSON.parse(textoResp);
      } catch {
        throw new Error(`El servidor no devolvió JSON (status ${response.status}): ${textoResp.slice(0, 300)}`);
      }
      console.log('📥 Respuesta data:', data);

      if (data.success) {
        setResultadoIA(data.resultado);
        setEditorIA(data.resultado);
        setEditandoIA(true);
        setMostrarIA(true);
        setGuardarAnalisis(true);
        setMensajeIA('Análisis del escrito de la contraparte completado');
      } else {
        let errorMsg = data.error || 'Error desconocido';

        if (response.status === 429) {
          errorMsg = '⚠️ Límite de uso de Gemini alcanzado. Esperá 24 horas o verificá tu API Key.';
        }

        console.error('Error en IA:', errorMsg);
        setMensajeIA('Error en IA: ' + errorMsg);
      }
      setCargandoIA(false);
    } catch (error) {
      if (error.name === 'AbortError') {
        console.log('📌 Cancelado');
        setMensajeIA('');
        setCargandoIA(false);
        return;
      }
      console.error('Error en ejecutarAnalisisContraparte:', error);
      setMensajeIA('Error: ' + error.message);
      setCargandoIA(false);
    }
  };

  const descargarWord = async () => {
    if (!editorIA.trim()) return;
    setDescargandoWord(true);
    try {
      const titulos = { resumir: 'Resumen del expediente', 'analizar-sentencia': 'Análisis de sentencia', 'analizar-contraparte': 'Análisis del escrito de la contraparte', estrategia: 'Estrategia sugerida' };
      const r = await fetch('/api/exportar-docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          numeroSAC: sac,
          texto: editorIA,
          tipo: accionIA === 'redactar-escrito' ? 'escrito' : 'informe',
          titulo: titulos[accionIA] || 'Informe',
        }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.error || `Error ${r.status}`);
      }
      const blob = await r.blob();
      const disp = r.headers.get('Content-Disposition') || '';
      const nombre = decodeURIComponent((disp.match(/filename\*=UTF-8''([^;]+)/) || [])[1] || `Escrito - ${sac}.docx`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setMensaje(`⚠️ No se pudo generar el Word: ${e.message}`);
    } finally {
      setDescargandoWord(false);
    }
  };

  const guardarAnalisisIA = async () => {
    if (!editorIA.trim()) {
      setMensaje('⚠️ No hay contenido para guardar');
      return;
    }

    if (!confirm('¿Guardar este análisis como actuación en el expediente?')) {
      setMensaje('Análisis descartado');
      setMostrarIA(false);
      setResultadoIA('');
      setEditorIA('');
      setGuardarAnalisis(false);
      return;
    }

    setCargando(true);
    try {
      const datos = {
        numeroSAC: sac,
        fecha: formatearFechaArgentina(getFechaHoyISO()), // Sin desfase y en DD/MM/AAAA
        tipo: 'Análisis',
        origen: 'Yo',
        contenido: editorIA,
        presentado: false,
        enviado: false,
        tienePDF: false,
        idPDFDrive: '',
        esBorrador: true,
        creadoPor: sessionEmail || 'sistema',
        compartidoCon: '',
      };

      const response = await fetch('/api/actuaciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datos),
      });

      const resultado = await response.json();

      if (resultado.success) {
        setMensaje('Análisis guardado como actuación');
        setMostrarIA(false);
        setResultadoIA('');
        setEditorIA('');
        setGuardarAnalisis(false);
        const reloadResponse = await fetch(`/api/actuaciones?numeroSAC=${sac}`);
        const reloadData = await reloadResponse.json();
        if (reloadData.actuaciones) {
          setActuaciones(reloadData.actuaciones);
        }
      } else {
        setMensaje('Error al guardar: ' + (resultado.error || 'Error desconocido'));
      }
    } catch (error) {
      console.error('Error al guardar:', error);
      setMensaje('Error: ' + error.message);
    } finally {
      setCargando(false);
    }
  };

  const guardarCorreccionIA = async () => {
    if (!resultadoIA || !editorIA || resultadoIA === editorIA) return;

    try {
      await fetch('/api/correcciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          numeroSAC: sac,
          tipo: accionIA === 'generar-escrito' ? 'Escrito' : accionIA,
          promptOriginal: '',
          textoGenerado: resultadoIA,
          textoCorregido: editorIA,
          usuario: sessionEmail,
        }),
      });
      console.log('Corrección guardada');
    } catch (error) {
      console.error('Error al guardar corrección:', error);
    }
  };

  const agregarPlazo = () => {
    // Generar ID único para nuevo plazo
    const idNuevo = `NEW_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Limpiar el plazo y abrir modal en el expediente
    setPlazoSeleccionado({
      ID: idNuevo,
      Numero_SAC: sac,
      Titulo: '',
      Descripcion: '',
      Fecha_Vencimiento: '',
      Fecha: '',
      Estado: 'Pendiente',
    });
    setMostrarModalEditarPlazo(true);
  };

  // ==========================================
  // FUNCIONES PARA COMPARTIR
  // ==========================================

  const compartirExpediente = async () => {
    if (!emailCompartir.trim()) {
      setMensajeCompartir('⚠️ Ingresá un email válido');
      return;
    }

    try {
      const compartidosActuales = expediente.Usuarios_Compartidos ? expediente.Usuarios_Compartidos.split(',').map(e => e.trim()) : [];
      
      if (compartidosActuales.includes(emailCompartir.trim())) {
        setMensajeCompartir('⚠️ El usuario ya está compartido');
        return;
      }

      const nuevosCompartidos = [...compartidosActuales, emailCompartir.trim()];
      const nuevoValor = nuevosCompartidos.join(', ');

      const response = await fetch('/api/actualizar-expediente', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          numeroSAC: sac,
          usuariosCompartidos: nuevoValor,
        }),
      });

      const resultado = await response.json();
      if (resultado.success) {
        setMensajeCompartir('Expediente compartido correctamente');
        setEmailCompartir('');
        setTimeout(() => router.reload(), 1500);
      } else {
        setMensajeCompartir('Error al compartir: ' + (resultado.error || 'Error desconocido'));
      }
    } catch (error) {
      console.error('Error al compartir:', error);
      setMensajeCompartir('Error: ' + error.message);
    }
  };

  // ==========================================
  // FUNCIONES PARA PLAZOS
  // ==========================================

  const cargarPlazos = async () => {
    setCargandoPlazos(true);
    try {
      const response = await fetch(`/api/agenda?numeroSAC=${sac}`);
      const data = await response.json();
      if (data.eventos) {
        setPlazos(data.eventos);
      }
    } catch (error) {
      console.error('Error al cargar plazos:', error);
    } finally {
      setCargandoPlazos(false);
    }
  };

  const abrirModalEditarPlazo = (plazo) => {
    setPlazoSeleccionado(plazo);
    setMostrarModalEditarPlazo(true);
  };

  const handleEditarPlazo = async (e) => {
    e.preventDefault();
    setMensaje('');
    setCargando(true);

    if (!plazoSeleccionado.Fecha || !plazoSeleccionado.Titulo) {
      setMensaje('⚠️ Fecha y Título son obligatorios');
      setCargando(false);
      return;
    }

    try {
      // Obtener usuario de la cookie o del contexto
      const usuarioCookie = document.cookie
        .split('; ')
        .find(row => row.startsWith('user='))
        ?.split('=')[1];
      
      let usuario = 'sistema';
      if (usuarioCookie) {
        try {
          // Decodificar URL-encoded y parsear JSON
          const userObj = JSON.parse(decodeURIComponent(usuarioCookie));
          usuario = userObj.email || 'sistema';
        } catch (e) {
          // Si no es JSON, usar la cookie tal cual (para compatibilidad)
          usuario = usuarioCookie;
        }
      }

      // Detectar si es nuevo o existente
      const esNuevo = plazoSeleccionado.ID && plazoSeleccionado.ID.startsWith('NEW_');

      if (esNuevo) {
        // POST: Crear nuevo plazo - exactamente como en agenda
        const response = await fetch('/api/agenda', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tipo: plazoSeleccionado.Tipo || 'Plazo',
            titulo: plazoSeleccionado.Titulo,
            descripcion: plazoSeleccionado.Descripcion || '',
            fecha: plazoSeleccionado.Fecha,
            hora: plazoSeleccionado.Hora || '',
            horaFin: plazoSeleccionado.Hora_Fin || '',
            lugar: plazoSeleccionado.Lugar || '',
            recordatorio: plazoSeleccionado.Recordatorio || 'SI',
            diasAntes: plazoSeleccionado.Dias_Antes || '1',
            estado: plazoSeleccionado.Estado || 'Pendiente',
            cliente: cliente?.Nombre_Cliente || '',
            numeroSAC: expediente?.Numero_SAC || '',
            compartidoCon: plazoSeleccionado.Compartido_Con || '',
            creadoPor: usuario,
          }),
        });

        const resultado = await response.json();
        if (resultado.success) {
          if (plazoSeleccionado._sugerencia) descartarSugerencia(plazoSeleccionado._sugerencia.clave);
          setMensaje('✅ Plazo creado correctamente');
          setMostrarModalEditarPlazo(false);
          // Recargar la página para mostrar el plazo nuevo
          setTimeout(() => router.replace(router.asPath), 800);
        } else {
          setMensaje(`❌ Error: ${resultado.error || 'Error desconocido'}`);
        }
      } else {
        // PUT: Actualizar plazo existente
        const response = await fetch('/api/agenda', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: plazoSeleccionado.ID,
            tipo: plazoSeleccionado.Tipo || 'Plazo',
            titulo: plazoSeleccionado.Titulo,
            descripcion: plazoSeleccionado.Descripcion || '',
            fecha: plazoSeleccionado.Fecha,
            hora: plazoSeleccionado.Hora || '',
            horaFin: plazoSeleccionado.Hora_Fin || '',
            lugar: plazoSeleccionado.Lugar || '',
            recordatorio: plazoSeleccionado.Recordatorio || 'SI',
            diasAntes: plazoSeleccionado.Dias_Antes || '1',
            estado: plazoSeleccionado.Estado || 'Pendiente',
            cliente: cliente?.Nombre_Cliente || '',
            numeroSAC: expediente?.Numero_SAC || '',
            compartidoCon: plazoSeleccionado.Compartido_Con || '',
          }),
        });

        const resultado = await response.json();
        if (resultado.success) {
          setMensaje('✅ Plazo actualizado correctamente');
          setMostrarModalEditarPlazo(false);
          // Recargar la página
          setTimeout(() => router.replace(router.asPath), 800);
        } else {
          setMensaje(`❌ Error: ${resultado.error || 'Error desconocido'}`);
        }
      }
    } catch (error) {
      setMensaje(`❌ Error: ${error.message}`);
    } finally {
      setCargando(false);
    }
  };

  const handleEliminarPlazo = async () => {
    if (!confirm('¿Estás seguro de eliminar este plazo?')) return;

    try {
      const response = await fetch(`/api/agenda?id=${plazoSeleccionado.ID}`, {
        method: 'DELETE',
      });
      const resultado = await response.json();

      if (resultado.success) {
        setMensaje('Plazo eliminado correctamente');
        setMostrarModalEditarPlazo(false);
        cargarPlazos();
      } else {
        setMensaje(`Error: ${resultado.error || 'Error desconocido'}`);
      }
    } catch (error) {
      setMensaje(`Error: ${error.message}`);
    }
  };

  const cargarComentarios = async () => {
    setCargandoComentarios(true);
    try {
      const response = await fetch(`/api/obtener-comentarios?numeroSAC=${encodeURIComponent(sac)}`);
      const data = await response.json();
      setComentarios(data.comentarios || []);
    } catch (error) {
      console.error('Error al cargar comentarios:', error);
      setComentarios([]);
    } finally {
      setCargandoComentarios(false);
    }
  };

  const handleAgregarComentario = async (e) => {
    e.preventDefault();
    if (!nuevoComentario.trim()) {
      return;
    }

    setCargandoGuardarComentario(true);

    try {
      const response = await fetch('/api/agregar-comentario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          numeroSAC: sac,
          comentario: nuevoComentario,
        }),
      });

      const resultado = await response.json();

      if (resultado.success) {
        setNuevoComentario('');
        // Pequeño delay para asegurar que Sheets sincronice
        setTimeout(() => {
          cargarComentarios();
        }, 200);
      } else {
        console.error('Error al agregar comentario:', resultado.error);
      }
    } catch (error) {
      console.error('Error:', error.message);
    } finally {
      setCargandoGuardarComentario(false);
    }
  };

  return (
    <div className="container exp-page">
      <div className="exp-head">
        <div className="exp-head-main">
          <div className="exp-breadcrumb">
            <button type="button" className="exp-breadcrumb-link" onClick={volver}>Expedientes</button>
            <span className="exp-breadcrumb-sep">/</span>
            <span>{sac}</span>
          </div>
          <h1 className="exp-title">Expediente {sac}</h1>
          <p className="exp-caratula">{expediente.Caratula || 'Carátula no registrada'}</p>
          <div className="exp-meta">
            <span className="exp-meta-item"><span className="exp-meta-label">Cliente</span>{cliente.Nombre_Cliente}</span>
            <span className="exp-meta-item"><span className="exp-meta-label">Juzgado</span>{expediente.Juzgado || 'No registrado'}</span>
            {expediente.Fuero && (
              <span className="exp-meta-item"><span className="exp-meta-label">Fuero</span>{expediente.Fuero}</span>
            )}
          </div>
          {expediente.Usuarios_Compartidos && (
            <div className="exp-shared">
              <span className="exp-meta-label">Compartido con</span>
              {expediente.Usuarios_Compartidos.split(',').map((email, idx) => (
                <span key={idx} className="lx-chip">{email.trim()}</span>
              ))}
            </div>
          )}
        </div>
        <div className="exp-head-actions">
          <button className="button button-secondary button-sm" onClick={volver}>
            <ArrowLeft size={15} /> Volver
          </button>
          <button
            className="button button-ghost button-sm lx-text-danger"
            onClick={eliminarExpediente}
            disabled={cargando}
            title="Eliminar expediente"
          >
            <Trash2 size={15} /> {cargando ? 'Eliminando…' : 'Eliminar'}
          </button>
        </div>
      </div>

      {/* Pestañas + acciones */}
      <div className="exp-tabbar">
        <div className="lx-tabs" role="tablist">
          {[
            { id: 'actuaciones', label: 'Actuaciones', count: actuaciones.length },
            { id: 'plazos', label: 'Plazos', count: null },
            { id: 'comentarios', label: 'Comentarios', count: comentarios.length || null },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className={`lx-tab${activeTab === t.id ? ' is-active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
              {t.count !== null && <span className="lx-tab-count">{t.count}</span>}
            </button>
          ))}
        </div>

        <div className="exp-toolbar">
          <button
            onClick={toggleFormulario}
            className={`button button-sm ${mostrarFormulario ? 'button-secondary' : ''}`}
          >
            {mostrarFormulario ? <><X size={15} /> Cerrar</> : <><Plus size={15} /> Actuación</>}
          </button>
          <button onClick={agregarPlazo} className="button button-secondary button-sm">
            <CalendarPlus size={15} /> Plazo
          </button>
          <button onClick={() => setMostrarModalCompartir(true)} className="button button-secondary button-sm">
            <Share2 size={15} /> Compartir
          </button>
          <button
            onClick={sincronizarConSAC}
            disabled={sincronizandoSAC}
            className="button button-secondary button-sm"
            title="Busca en el SAC los movimientos de este expediente (por su número) y agrega los que falten"
          >
            <RefreshCw size={15} className={sincronizandoSAC ? 'lx-spin' : ''} />
            {sincronizandoSAC ? 'Sincronizando…' : 'Sincronizar SAC'}
          </button>

          <div style={{ position: 'relative' }}>
            <button
              onClick={() => { setMostrarMenuPDF(!mostrarMenuPDF); setMostrarMenuIA(false); }}
              disabled={generandoPDF}
              className="button button-secondary button-sm"
              title="Descargar un PDF con carátula y una actuación por hoja"
            >
              <FileDown size={15} /> {generandoPDF ? 'Generando…' : 'PDF'} <ChevronDown size={14} />
            </button>
            {mostrarMenuPDF && (
              <div className="lx-menu">
                {[
                  { label: 'Expediente completo', valor: false },
                  { label: 'Solo importantes', valor: true },
                ].map((op) => (
                  <button key={op.label} type="button" className="lx-menu-item" onClick={() => exportarPDF(op.valor)}>
                    {op.valor ? <Star size={15} /> : <FileText size={15} />} {op.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ position: 'relative' }}>
            <button
              onClick={() => { setMostrarMenuIA(!mostrarMenuIA); setMostrarMenuPDF(false); }}
              className="button button-sm lx-button-ai"
            >
              <Sparkles size={15} /> {cargandoIA ? 'Pensando…' : 'IA'} <ChevronDown size={14} />
            </button>
            {mostrarMenuIA && (
              <div className="lx-menu">
                {[
                  { accion: 'resumir', label: 'Resumir expediente' },
                  { accion: 'analizar-sentencia', label: 'Analizar sentencia' },
                  { accion: 'analizar-contraparte', label: 'Analizar escrito de contraparte' },
                  { accion: 'estrategia', label: 'Sugerir estrategia' },
                  { accion: 'redactar-escrito', label: 'Redactar escrito (Word)' },
                ].map((op) => (
                  <button
                    key={op.accion}
                    type="button"
                    className="lx-menu-item"
                    disabled={cargandoIA}
                    onClick={() => { ejecutarIA(op.accion); setMostrarMenuIA(false); }}
                  >
                    {op.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Contenido de las pestañas */}
      <div style={{ minHeight: '300px' }}>
        {/* Pestaña Actuaciones */}
        {activeTab === 'actuaciones' && (
          <div>
            {/* Formulario para nueva actuación */}
            {mostrarFormulario && (
              <div className="lx-card exp-form">
                <h3 className="lx-card-title">Nueva actuación</h3>
                <form onSubmit={handleSubmit}>
                  <div className="exp-form-grid">
                    <div>
                      <label>Fecha *</label>
                      <input
                        type="date"
                        name="fecha"
                        value={nuevaActuacion.fecha}
                        onChange={handleChange}
                        required
                      />
                    </div>
                    <div>
                      <label>Tipo *</label>
                      <select
                        name="tipo"
                        value={nuevaActuacion.tipo}
                        onChange={handleChange}
                        required
                      >
                        {tiposActuacion.map(t => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                    {nuevaActuacion.tipo === 'Otro' && (
                      <div>
                        <label>Especificar Tipo *</label>
                        <input
                          type="text"
                          name="tipoOtro"
                          value={nuevaActuacion.tipoOtro}
                          onChange={handleChange}
                          placeholder="Ej: Oficio, Nota, etc."
                            required
                        />
                      </div>
                    )}
                    <div>
                      <label>Origen</label>
                      <select
                        name="origen"
                        value={nuevaActuacion.origen}
                        onChange={handleChange}
                      >
                        {origenes.map(o => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label>Estado *</label>
                      <select
                        name="estado"
                        value={nuevaActuacion.estado}
                        onChange={handleChange}
                      >
                        <option value="Borrador">Borrador</option>
                        <option value="Presentado">Presentado</option>
                        <option value="Enviado">Enviado</option>
                      </select>
                    </div>
                  </div>
                  <div style={{ marginTop: '16px' }}>
                    <label>Contenido *</label>
                    <EditorTexto
                      initialValue={nuevaActuacion.contenido}
                      onChange={(value) => setNuevaActuacion(prev => ({ ...prev, contenido: value }))}
                      minHeight="150px"
                    />
                  </div>

                  {mensaje && (
                    <div className={`alert ${mensaje.includes('✅') ? 'alert-success' : 'alert-urgent'}`} style={{ marginTop: '16px', marginBottom: 0 }}>
                      {mensaje}
                    </div>
                  )}
                  <div className="exp-form-actions">
                    <button type="submit" className="button button-sm" disabled={cargando}>
                      {cargando ? 'Guardando…' : 'Guardar actuación'}
                    </button>
                    <button 
                      type="button" 
                      onClick={toggleFormulario} 
                      className="button button-secondary button-sm"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              </div>
            )}

            {sugerenciasPlazos.length > 0 && (
              <div className="lx-sug">
                <div className="lx-sug-head">
                  <span>⏰ Posibles plazos detectados en decretos recientes ({sugerenciasPlazos.length})</span>
                </div>
                {sugerenciasPlazos.slice(0, 6).map((sug) => (
                  <div key={sug.clave} className="lx-sug-item">
                    <div className="lx-sug-texto">
                      <div className="lx-sug-titulo">
                        {sug.titulo} · {sug.tipo === 'Audiencia'
                          ? `${isoADDMM(sug.vence)}${sug.hora ? ` ${sug.hora} hs` : ''}`
                          : `vence aprox. ${isoADDMM(sug.vence)}`}
                      </div>
                      <div className="lx-sug-frase">
                        {sug.tipo === 'Plazo' ? `Contado desde el decreto del ${isoADDMM(sug.fechaAct)}. ` : `Decreto del ${isoADDMM(sug.fechaAct)}. `}
                        “{sug.frase}”
                      </div>
                    </div>
                    <div className="lx-sug-acciones">
                      <button type="button" className="lx-sug-btn is-primario" onClick={() => agregarPlazoDesdeSugerencia(sug)}>Agregar a Agenda</button>
                      <button type="button" className="lx-sug-btn" onClick={() => descartarSugerencia(sug.clave)} title="No volver a mostrar">Descartar</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Feed de actuaciones */}
            <div className="exp-feed-head">
              <h2 className="exp-feed-title">
                Historial
                <span className="lx-tab-count">
                  {(soloImportantes || palabrasBusqueda.length > 0)
                    ? `${actuaciones.filter((a) => (!soloImportantes || a.Importante === 'SI') && coincideBusqueda(a)).length} de ${actuaciones.length}`
                    : actuaciones.length}
                </span>
              </h2>
              <div className="exp-feed-tools">
                <div className="exp-feed-search">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                  <input
                    type="text"
                    value={busquedaAct}
                    onChange={(e) => setBusquedaAct(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape') setBusquedaAct(''); }}
                    placeholder="Buscar en las actuaciones…"
                    aria-label="Buscar en las actuaciones"
                  />
                  {busquedaAct && (
                    <button type="button" className="exp-feed-search-clear" onClick={() => setBusquedaAct('')} title="Borrar búsqueda" aria-label="Borrar búsqueda">×</button>
                  )}
                </div>
                <button
                  type="button"
                  className="button button-secondary button-sm"
                  onClick={() => setMasViejasPrimero(!masViejasPrimero)}
                  title="Cambiar el orden del historial"
                >
                  <ArrowDownUp size={15} /> {masViejasPrimero ? 'Más antiguas primero' : 'Más recientes primero'}
                </button>
                <button
                  type="button"
                  className={`button button-secondary button-sm${soloImportantes ? ' is-starred' : ''}`}
                  onClick={() => setSoloImportantes(!soloImportantes)}
                >
                  <Star size={15} fill={soloImportantes ? 'currentColor' : 'none'} /> Solo importantes
                </button>
              </div>
            </div>
            {soloImportantes && actuaciones.filter((a) => a.Importante === 'SI').length === 0 && (
              <div className="lx-empty">Todavía no marcaste ninguna actuación como importante. Usá la estrella de cada una.</div>
            )}
            {palabrasBusqueda.length > 0 && actuaciones.length > 0 && !actuaciones.some((a) => (!soloImportantes || a.Importante === 'SI') && coincideBusqueda(a)) && (
              <div className="lx-empty">Ninguna actuación contiene “{busquedaAct.trim()}”{soloImportantes ? ' entre las importantes' : ''}.</div>
            )}
            {actuaciones.length === 0 ? (
              <div className="lx-empty">No hay actuaciones registradas para este expediente.</div>
            ) : (
              <div className="exp-feed">
                {(masViejasPrimero ? [...actuaciones].map((act, index) => ({ act, index })).reverse() : actuaciones.map((act, index) => ({ act, index }))).map(({ act, index }) => {
                  if (soloImportantes && act.Importante !== 'SI') return null;
                  if (!coincideBusqueda(act)) return null;
                  const fragmento = fragmentoBusqueda(act.Contenido);
                  const resumen = fragmento || getResumen(act.Contenido, 200);
                  const estaExpandido = expandidos[index] || false;
                  const tieneMas = limpiarMarcadorSAC(act.Contenido).length > 200;
                  const esBorrador = act.Es_Borrador === 'SI';
                  const esCreador = act.Creado_Por === sessionEmail;
                  const esApertura = act.Tipo === 'Apertura';
                  const puedeEditarAct = esApertura || (esBorrador && esCreador);
                  const estaEditando = editando === index;
                  const tienePDF = act.Tiene_PDF === 'SI' && act.ID_PDF_Drive;
                  const clasif = clasificarActuacion(act, nombreUsuario);
                  const paleta = CATEGORIAS[clasif.categoria];

                  return (
                    <div
                      key={index}
                      className={`act-card${estaEditando ? ' is-editing' : ''}${esBorrador ? ' is-draft' : ''}`}
                      style={{
                        '--act-bg': esBorrador ? '#fffbeb' : paleta.fondo,
                        '--act-bg-hover': esBorrador ? '#fef3c7' : paleta.hover,
                        '--act-border': esBorrador ? '#fde68a' : paleta.borde,
                        '--act-accent': esBorrador ? '#f59e0b' : paleta.acento || paleta.borde,
                      }}
                      onClick={() => !estaEditando && toggleExpandir(index)}
                    >
                      {estaEditando ? (
                        <div onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                            <div>
                              <label>Fecha</label>
                              <input
                                id={`edit_fecha_${index}`}
                                type="date"
                                defaultValue={parsearFechaArgentina(act.Fecha)} // Convertimos DD/MM/AAAA a YYYY-MM-DD para el input
                              />
                            </div>
                            <div>
                              <label>Tipo</label>
                              <select
                                id={`edit_tipo_${index}`}
                                defaultValue={act.Tipo}
                              >
                                {tiposActuacion.map(t => (
                                  <option key={t} value={t}>{t}</option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label>Origen</label>
                              <select
                                id={`edit_origen_${index}`}
                                defaultValue={act.Origen || 'Yo'}
                              >
                                {origenes.map(o => (
                                  <option key={o} value={o}>{o}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <div>
                            <label>Contenido</label>
                            <textarea
                              id={`edit_contenido_${index}`}
                              defaultValue={act.Contenido || ''}
                              className="textarea-sm"
                            />
                          </div>
                          <div style={{ marginTop: '10px', display: 'flex', gap: '10px' }}>
                            <button onClick={() => editarActuacion(act, index)} className="button button-sm">
                              Guardar cambios
                            </button>
                            <button onClick={() => setEditando(null)} className="button button-secondary button-sm">
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="act-head">
                            <div className="act-head-main">
                              <span className="act-title">{act.Tipo || 'Actuación'}</span>
                              <span className="act-pill" style={{ color: paleta.texto, borderColor: paleta.borde }}>
                                {clasif.etiqueta}
                              </span>
                              {act.Presentado === 'SI' && <span className="badge badge-success">Presentado</span>}
                              {act.Enviado === 'SI' && <span className="badge badge-info">Enviado</span>}
                              {esBorrador && act.Presentado !== 'SI' && act.Enviado !== 'SI' && (
                                <span className="badge badge-warning">Borrador</span>
                              )}
                              {tienePDF && <span className="badge badge-neutral"><Paperclip size={12} /> PDF</span>}
                              <span className="act-date">{formatearFechaArgentina(act.Fecha) || 'Sin fecha'}</span>
                            </div>
                            <div className="act-actions" onClick={(e) => e.stopPropagation()}>
                              <select
                                className="act-select"
                                value={act.Categoria_Manual || ''}
                                onChange={(e) => cambiarPresentante(act, e.target.value)}
                                title="Corregir quién presentó esta actuación (solo cambia lo que muestra LexHub)"
                              >
                                {OPCIONES_PRESENTANTE.map((o) => (
                                  <option key={o.valor} value={o.valor}>{o.valor ? `Presentó: ${o.etiqueta}` : 'Presentó: auto'}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className={`lx-icon-btn${act.Importante === 'SI' ? ' is-starred' : ''}`}
                                onClick={() => toggleImportante(act)}
                                title={act.Importante === 'SI' ? 'Quitar de importantes' : 'Marcar como importante'}
                                aria-label="Importante"
                              >
                                <Star size={16} fill={act.Importante === 'SI' ? 'currentColor' : 'none'} />
                              </button>
                              {puedeEditarAct && (
                                <>
                                  <button type="button" className="lx-icon-btn" onClick={() => editarActuacion(act, index)} title="Editar" aria-label="Editar">
                                    <Pencil size={15} />
                                  </button>
                                  <button type="button" className="lx-icon-btn lx-text-danger" onClick={() => eliminarActuacion(act)} title="Eliminar" aria-label="Eliminar">
                                    <Trash2 size={15} />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="lx-icon-btn"
                                onClick={() => toggleExpandir(index)}
                                title={estaExpandido ? 'Contraer' : 'Expandir'}
                                aria-label={estaExpandido ? 'Contraer' : 'Expandir'}
                              >
                                <ChevronDown size={16} style={{ transform: estaExpandido ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
                              </button>
                            </div>
                          </div>

                          {!estaExpandido && (
                            <div className="act-body">
                              {resumen ? (
                                <>
                                  {resaltar(resumen)}
                                  {tieneMas && <span className="act-more"> Leer más</span>}
                                </>
                              ) : (
                                <em className="act-empty">Sin contenido</em>
                              )}
                            </div>
                          )}

                          {estaExpandido && act.Contenido && (
                            <div className="act-full" onClick={(e) => e.stopPropagation()}>
                              {resaltar(limpiarMarcadorSAC(act.Contenido))}
                            </div>
                          )}

                          {tienePDF && (
                            <div style={{ marginTop: '10px' }}>
                              <a
                                href={`https://drive.google.com/file/d/${act.ID_PDF_Drive}/view`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="act-link"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Paperclip size={14} /> Ver PDF adjunto
                              </a>
                            </div>
                          )}

                          {act.Creado_Por && (
                            <div className="act-author">Cargada por {act.Creado_Por}</div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Pestaña Plazos */}
        {activeTab === 'plazos' && (
          <div>
            <h2>Plazos del Expediente</h2>
            {cargandoPlazos ? (
              <p>Cargando plazos...</p>
            ) : plazos.length === 0 ? (
              <p style={{ color: '#4a5568' }}>No hay plazos registrados para este expediente.</p>
            ) : (
              <div>
                {/* Plazos vencidos */}
                {plazosVencidos.length > 0 && (
                  <>
                    <h3 style={{ color: '#991b1b' }}>Vencidos ({plazosVencidos.length})</h3>
                    {plazosVencidos.map((plazo, index) => (
                      <PlazoCard key={index} plazo={plazo} onClick={() => abrirModalEditarPlazo(plazo)} vencido />
                    ))}
                  </>
                )}
                
                {/* Plazos pendientes */}
                {plazosPendientes.length > 0 && (
                  <>
                    <h3 style={{ color: '#d97706' }}>Pendientes ({plazosPendientes.length})</h3>
                    {plazosPendientes.map((plazo, index) => (
                      <PlazoCard key={index} plazo={plazo} onClick={() => abrirModalEditarPlazo(plazo)} />
                    ))}
                  </>
                )}
                
                {/* Plazos completados */}
                {plazosCompletados.length > 0 && (
                  <>
                    <h3>Completados ({plazosCompletados.length})</h3>
                    {plazosCompletados.map((plazo, index) => (
                      <PlazoCard key={index} plazo={plazo} onClick={() => abrirModalEditarPlazo(plazo)} completado />
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Pestaña Comentarios */}
        {activeTab === 'comentarios' && (
          <div>
            <h2>Comentarios del Expediente</h2>
            
            {/* Formulario para agregar comentario */}
            <div style={{
              backgroundColor: '#f7fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              padding: '15px',
              marginBottom: '20px'
            }}>
              <form onSubmit={handleAgregarComentario}>
                <label style={{ display: 'block', marginBottom: '8px', fontWeight: 'bold' }}>
                  Nuevo Comentario
                </label>
                <textarea
                  value={nuevoComentario}
                  onChange={(e) => setNuevoComentario(e.target.value)}
                  placeholder="Escribe un comentario interno..."
                  style={{
                    width: '100%',
                    minHeight: '80px',
                    padding: '10px',
                    border: '1px solid #e2e8f0',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    resize: 'vertical'
                  }}
                />
                <button
                  type="submit"
                  disabled={!nuevoComentario.trim() || cargandoGuardarComentario}
                  style={{
                    marginTop: '10px',
                    backgroundColor: '#38a169',
                    color: 'white',
                    padding: '8px 16px',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontWeight: 'bold'
                  }}
                >
                  {cargandoGuardarComentario ? '📤 Guardando...' : '📤 Agregar Comentario'}
                </button>
              </form>
            </div>

            {/* Lista de comentarios */}
            <div>
              {cargandoComentarios ? (
                <p>Cargando comentarios...</p>
              ) : comentarios.length === 0 ? (
                <p style={{ color: '#4a5568' }}>No hay comentarios aún. ¡Sé el primero en comentar!</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {comentarios.map((comentario, index) => (
                    <div
                      key={index}
                      style={{
                        backgroundColor: 'white',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        padding: '12px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <strong style={{ color: '#2d3748' }}>👤 {comentario.autor}</strong>
                        <span style={{ fontSize: '0.85rem', color: '#718096' }}>
                          {comentario.fecha}
                        </span>
                      </div>
                      <p style={{ margin: 0, color: '#4a5568', lineHeight: '1.5' }}>
                        {comentario.comentario}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modales que ya existían */}
      {/* Modal de selección de sentencia */}
      {mostrarSeleccionSentencia && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1000
        }} onClick={() => setMostrarSeleccionSentencia(false)}>
          <div style={{
            backgroundColor: 'white',
            padding: '30px',
            borderRadius: '12px',
            maxWidth: '600px',
            width: '90%',
            maxHeight: '85vh',
            overflowY: 'auto',
            boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
          }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ color: '#1a202c' }}>{accionIA === 'analizar-contraparte' ? 'Seleccionar escrito' : 'Seleccionar Sentencia'}</h2>
            <p style={{ color: '#4a5568', marginBottom: '15px' }}>
              {accionIA === 'analizar-contraparte'
                ? 'Elegí cuál escrito de este expediente querés analizar:'
                : 'Hay múltiples sentencias en este expediente. Seleccioná cuál querés analizar:'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {sentencias.map((sent, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    setMostrarSeleccionSentencia(false);
                    if (accionIA === 'analizar-contraparte') {
                      ejecutarAnalisisContraparte(sent.Contenido);
                    } else {
                      ejecutarAnalisisSentencia(sent.Contenido);
                    }
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    height: 'auto',
                    backgroundColor: '#f7fafc',
                    color: '#1a202c',
                    padding: '12px',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    textAlign: 'left',
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                    cursor: 'pointer'
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#edf2f7'}
                  onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#f7fafc'}
                >
                  <strong>{sent.Tipo}</strong> - {formatearFechaArgentina(sent.Fecha)}
                  {(() => {
                    const limpio = limpiarMarcadorSAC(sent.Contenido);
                    const m = /presentado por:\s*([^\n]+)/i.exec(limpio);
                    const presentadoPor = m ? m[1].replace(/^presentado por:\s*/i, '').trim() : null;
                    return presentadoPor ? (
                      <div style={{ fontSize: '0.85rem', color: '#4a5568', marginTop: '4px' }}>
                        Presentado por: {presentadoPor}
                      </div>
                    ) : null;
                  })()}
                </button>
              ))}
            </div>
            <button
              onClick={() => setMostrarSeleccionSentencia(false)}
              style={{ marginTop: '15px', backgroundColor: '#718096' }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Modal de IA */}
      {mostrarIA && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1000
        }} onClick={() => {
          if (!editandoIA) setMostrarIA(false);
        }}>
          <div style={{
            backgroundColor: 'white',
            padding: '30px',
            borderRadius: '12px',
            maxWidth: '800px',
            width: '95%',
            maxHeight: '90vh',
            overflow: 'auto',
            boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
          }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
              <h2>
                {accionIA === 'resumir' && 'Resumen del Expediente'}
                {accionIA === 'analizar-sentencia' && 'Análisis de Sentencia'}
                {accionIA === 'analizar-contraparte' && '⚖️ Análisis de Escrito de la Contraparte'}
                {accionIA === 'estrategia' && '💡 Estrategia Sugerida'}
                {accionIA === 'redactar-escrito' && `📝 ${tipoEscrito}`}
              </h2>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {editandoIA && (
                  <button type="button" onClick={descargarWord} className="button button-sm" disabled={descargandoWord}>
                    {descargandoWord ? 'Generando…' : '⬇ Descargar Word'}
                  </button>
                )}
                {editandoIA && (
                  <>
                    {guardarAnalisis && (
                      <button 
                        onClick={guardarAnalisisIA} 
                        className="button button-success button-sm"
                        disabled={cargando}
                      >
                        {cargando ? 'Guardando...' : '💾 Guardar como Actuación'}
                      </button>
                    )}
                    <button 
                      onClick={guardarCorreccionIA} 
                      className="button button-warning button-sm"
                    >
                      Guardar Corrección
                    </button>
                  </>
                )}
                <button 
                  onClick={() => { setMostrarIA(false); setResultadoIA(''); setEditorIA(''); setGuardarAnalisis(false); }} 
                  className="button button-secondary button-sm"
                >
                  Cerrar
                </button>
              </div>
            </div>

            {editandoIA ? (
              <>
                <EditorTexto 
                  initialValue={editorIA}
                  onChange={(value) => setEditorIA(value)}
                  minHeight="300px"
                />
                <div style={{ marginTop: '10px', fontSize: '0.8rem', color: '#a0aec0' }}>
                  {accionIA === 'resumir' && '💡 Podés editar el resumen antes de guardarlo.'}
                  {accionIA === 'analizar-sentencia' && '💡 Podés editar el análisis antes de guardarlo como actuación.'}
                  {accionIA === 'analizar-contraparte' && '💡 Podés editar el análisis antes de guardarlo como actuación.'}
                  {accionIA === 'estrategia' && '💡 Podés editar la estrategia antes de guardarla.'}
                  {accionIA === 'redactar-escrito' && '💡 Revisá el borrador, completá lo marcado como [COMPLETAR] y descargalo en Word. Los cambios que hagas acá se incluyen en el Word.'}
                </div>
              </>
            ) : (
              <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.95rem', lineHeight: '1.6', maxHeight: '500px', overflow: 'auto' }}>
                {resultadoIA || 'Generando respuesta...'}
              </div>
            )}

            {mensaje && (
              <div style={{ 
                marginTop: '15px', 
                padding: '10px', 
                borderRadius: '8px', 
                backgroundColor: mensaje.includes('✅') ? '#c6f6d5' : '#fed7d7', 
                color: mensaje.includes('✅') ? '#22543d' : '#9b2c2c' 
              }}>
                {mensaje}
              </div>
            )}
          </div>
        </div>
      )}

      {mostrarRedactar && (
        <div className="lx-modal-overlay" onClick={() => setMostrarRedactar(false)}>
          <div className="lx-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lx-modal-head">
              <h2>Redactar escrito con IA</h2>
              <button type="button" className="lx-icon-btn" onClick={() => setMostrarRedactar(false)} aria-label="Cerrar">×</button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMostrarRedactar(false);
                ejecutarIA('redactar-escrito', { tipoEscrito, instrucciones: instruccionesEscrito });
              }}
            >
              <label>Tipo de escrito</label>
              <select value={tipoEscrito} onChange={(e) => setTipoEscrito(e.target.value)} style={{ width: '100%' }}>
                {['Contesta traslado', 'Solicita', 'Ofrece prueba', 'Acompaña documental', 'Contesta demanda', 'Expresa agravios', 'Contesta agravios', 'Solicita cuota alimentaria provisoria', 'Solicita régimen comunicacional', 'Manifiesta', 'Otro'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <label style={{ marginTop: '12px', display: 'block' }}>¿Qué tiene que decir? (opcional pero recomendado)</label>
              <textarea
                rows={6}
                value={instruccionesEscrito}
                onChange={(e) => setInstruccionesEscrito(e.target.value)}
                placeholder="Ej.: contestar el traslado del pedido de modificación del régimen, oponerse porque el padre no cumple los horarios actuales, ofrecer como prueba los mensajes de WhatsApp y la testimonial de la abuela."
                style={{ width: '100%', fontSize: '0.875rem' }}
              />
              <div className="dash-hint" style={{ marginTop: '8px' }}>
                Usa las actuaciones del expediente, tus modelos de la Biblioteca y tus datos de Mi perfil (nombre, matrícula y domicilio constituido).
                {soloImportantes ? ' Como tenés activado “Solo importantes”, solo lee las actuaciones marcadas.' : ''}
              </div>
              <div className="lx-modal-actions">
                <button type="button" className="button button-secondary button-sm" onClick={() => setMostrarRedactar(false)}>Cancelar</button>
                <button type="submit" className="button button-sm" disabled={cargandoIA}>Redactar</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de compartir */}
      {mostrarModalCompartir && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1000
        }} onClick={() => setMostrarModalCompartir(false)}>
          <div style={{
            backgroundColor: 'white',
            padding: '30px',
            borderRadius: '12px',
            maxWidth: '400px',
            width: '90%',
            boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
          }} onClick={(e) => e.stopPropagation()}>
            <h2>Compartir Expediente</h2>
            <p style={{ color: '#4a5568', marginBottom: '15px' }}>
              Ingresá el email del usuario con quien querés compartir este expediente.
            </p>
            <input
              type="email"
              value={emailCompartir}
              onChange={(e) => setEmailCompartir(e.target.value)}
              placeholder="email@ejemplo.com"
              style={{ width: '100%', padding: '10px', border: '1px solid #e2e8f0', borderRadius: '8px', marginBottom: '10px' }}
            />
            {mensajeCompartir && (
              <div style={{ 
                padding: '10px', 
                borderRadius: '8px', 
                backgroundColor: mensajeCompartir.includes('✅') ? '#c6f6d5' : '#fed7d7', 
                color: mensajeCompartir.includes('✅') ? '#22543d' : '#9b2c2c',
                marginBottom: '10px'
              }}>
                {mensajeCompartir}
              </div>
            )}
            <div style={{ display: 'flex', gap: '10px' }}>
              <button onClick={compartirExpediente} className="button button-primary button-sm">
                Compartir
              </button>
              <button onClick={() => { setMostrarModalCompartir(false); setMensajeCompartir(''); }} className="button button-secondary button-sm">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de edición de plazo */}
      {mostrarModalEditarPlazo && plazoSeleccionado && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 1000,
          }}
          onClick={() => setMostrarModalEditarPlazo(false)}
        >
          <div
            style={{
              backgroundColor: 'white',
              padding: '30px',
              borderRadius: '12px',
              maxWidth: '600px',
              width: '90%',
              maxHeight: '80vh',
              overflow: 'auto',
              boxShadow: '0 4px 6px rgba(0,0,0,0.1)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2>{plazoSeleccionado.Titulo}</h2>
            <form onSubmit={handleEditarPlazo}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px' }}>
                <div>
                  <label><strong>Tipo</strong></label>
                  <select
                    value={plazoSeleccionado.Tipo || 'Plazo'}
                    onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Tipo: e.target.value })}
                    style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px' }}
                  >
                    <option value="Entrevista">Entrevista</option>
                    <option value="Plazo">Plazo</option>
                    <option value="Audiencia">Audiencia</option>
                    <option value="Pericia">Pericia</option>
                    <option value="Otro">Otro</option>
                  </select>
                </div>

                <div>
                  <label><strong>Fecha</strong></label>
                  <input
                    type="date"
                    value={parsearFechaArgentina(plazoSeleccionado.Fecha) || ''}
                    onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Fecha: e.target.value })}
                    style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px' }}
                  />
                </div>

                <div>
                  <label><strong>Hora</strong></label>
                  <input
                    type="time"
                    value={plazoSeleccionado.Hora || ''}
                    onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Hora: e.target.value })}
                    style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px' }}
                  />
                </div>

                <div>
                  <label><strong>Estado</strong></label>
                  <select
                    value={plazoSeleccionado.Estado || 'Pendiente'}
                    onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Estado: e.target.value })}
                    style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px' }}
                  >
                    <option value="Pendiente">Pendiente</option>
                    <option value="Completado">Completado</option>
                    <option value="Cancelado">Cancelado</option>
                  </select>
                </div>
              </div>

              <CalculadoraPlazo
                key={plazoSeleccionado.ID}
                extras={diasInhabiles}
                desdeInicial={plazoSeleccionado._sugerencia?.tipo === 'Plazo' ? plazoSeleccionado._sugerencia.fechaAct : ''}
                diasIniciales={plazoSeleccionado._sugerencia?.dias || ''}
                habilesInicial={plazoSeleccionado._sugerencia ? plazoSeleccionado._sugerencia.habiles !== false : true}
                onUsar={(fecha) => setPlazoSeleccionado((p) => ({ ...p, Fecha: fecha }))}
                onAdministrar={() => setMostrarInhabiles(true)}
              />

              <div style={{ marginTop: '15px' }}>
                <label><strong>Título</strong></label>
                <input
                  type="text"
                  value={plazoSeleccionado.Titulo || ''}
                  onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Titulo: e.target.value })}
                  style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px' }}
                />
              </div>

              <div style={{ marginTop: '15px' }}>
                <label><strong>Descripción</strong></label>
                <textarea
                  value={plazoSeleccionado.Descripcion || ''}
                  onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Descripcion: e.target.value })}
                  style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px', minHeight: '60px' }}
                />
              </div>

              <div style={{ marginTop: '15px' }}>
                <label><strong>Lugar</strong></label>
                <input
                  type="text"
                  value={plazoSeleccionado.Lugar || ''}
                  onChange={(e) => setPlazoSeleccionado({ ...plazoSeleccionado, Lugar: e.target.value })}
                  style={{ width: '100%', padding: '8px', border: '1px solid #e2e8f0', borderRadius: '4px' }}
                />
              </div>

              {mensaje && (
                <div
                  style={{
                    marginTop: '15px',
                    padding: '10px',
                    borderRadius: '8px',
                    backgroundColor: mensaje.includes('✅') ? '#c6f6d5' : '#fed7d7',
                    color: mensaje.includes('✅') ? '#22543d' : '#9b2c2c',
                  }}
                >
                  {mensaje}
                </div>
              )}

              <div style={{ marginTop: '15px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button type="submit" className="button button-primary button-sm" disabled={cargando}>
                  {cargando ? 'Guardando...' : '💾 Guardar Cambios'}
                </button>
                {!(plazoSeleccionado.ID && String(plazoSeleccionado.ID).startsWith('NEW_')) && (
                  <button type="button" onClick={handleEliminarPlazo} className="button button-danger button-sm">
                    Eliminar
                  </button>
                )}
                <button type="button" onClick={() => { setMostrarModalEditarPlazo(false); setMensaje(''); }} className="button button-secondary button-sm">
                  Cerrar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {mostrarInhabiles && (
        <DiasInhabilesModal dias={diasInhabiles} onCambio={setDiasInhabiles} onCerrar={() => setMostrarInhabiles(false)} />
      )}

      {mensajeIA && (
        <div
          onClick={() => setMensajeIA('')}
          style={{
            position: 'fixed',
            top: '20px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1300,
            maxWidth: '600px',
            width: '90%',
            padding: '14px 18px',
            borderRadius: '8px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
            cursor: 'pointer',
            backgroundColor: mensajeIA.toLowerCase().includes('error') ? '#fed7d7' : '#c6f6d5',
            color: mensajeIA.toLowerCase().includes('error') ? '#9b2c2c' : '#22543d',
            fontSize: '0.9rem',
            fontWeight: 500,
          }}
        >
          {mensajeIA} <span style={{ opacity: 0.6, fontWeight: 400 }}>(click para cerrar)</span>
        </div>
      )}

      {cargandoIA && (
        <div style={{position:'fixed',top:0,left:0,width:'100%',height:'100%',backgroundColor:'rgba(0,0,0,0.7)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:1001}}>
          <div style={{backgroundColor:'white',padding:'40px',borderRadius:'12px',textAlign:'center',boxShadow:'0 4px 20px rgba(0,0,0,0.3)',minWidth:'300px'}}>
            <div style={{fontSize:'48px',marginBottom:'20px',animation:'spin 1s linear infinite'}}>⚙️</div>
            <h2 style={{marginBottom:'10px',color:'#1e40af'}}>Procesando IA...</h2>
            <p style={{color:'#64748b',marginBottom:'30px'}}>Generando análisis. Esto puede tomar unos segundos.</p>
            <button onClick={()=>{if(abortControllerRef.current)abortControllerRef.current.abort();setCargandoIA(false);}} style={{backgroundColor:'#e53e3e',color:'white',border:'none',padding:'10px 20px',borderRadius:'6px',cursor:'pointer',fontSize:'14px',minWidth:'150px'}}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
