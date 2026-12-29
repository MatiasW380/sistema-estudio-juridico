const $ = (id) => document.getElementById(id);
const hora = (t) => (t ? new Date(t).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

function mostrar(estado) {
  const caja = $('estado');
  const e = estado || {};
  caja.className = `estado ${e.ultimoResultado === 'ok' ? 'ok' : e.ultimoResultado ? 'error' : ''}`;
  caja.innerHTML = '';
  const principal = document.createElement('div');
  principal.textContent = e.mensaje || 'Todavía no se envió ninguna sesión.';
  caja.appendChild(principal);
  const det = document.createElement('div');
  det.className = 'detalle';
  det.textContent = `Último envío: ${hora(e.ultimoEnvio)} · Último chequeo: ${hora(e.ultimoChequeo)}`;
  caja.appendChild(det);
}

async function iniciar() {
  const { lexhubUrl } = await chrome.storage.sync.get('lexhubUrl');
  $('url').value = lexhubUrl || 'https://sistema-estudio-juridico-dusky.vercel.app';
  mostrar(await chrome.runtime.sendMessage({ accion: 'estado' }));
}

$('guardar').addEventListener('click', async () => {
  let url = $('url').value.trim().replace(/\/+$/, '');
  if (!/^https:\/\//.test(url)) { mostrar({ ultimoResultado: 'error', mensaje: 'La dirección tiene que empezar con https://' }); return; }
  const origen = `${new URL(url).origin}/*`;
  // si no es *.vercel.app, hay que pedir permiso para ese dominio
  if (!/\.vercel\.app$/.test(new URL(url).hostname)) {
    const ok = await chrome.permissions.request({ origins: [origen] });
    if (!ok) { mostrar({ ultimoResultado: 'error', mensaje: 'Sin ese permiso la extensión no puede hablar con LexHub.' }); return; }
  }
  await chrome.storage.sync.set({ lexhubUrl: url });
  mostrar(await chrome.runtime.sendMessage({ accion: 'conectar' }));
});

$('conectar').addEventListener('click', async () => {
  $('conectar').textContent = 'Conectando…';
  mostrar(await chrome.runtime.sendMessage({ accion: 'conectar' }));
  $('conectar').textContent = 'Conectar ahora';
});

$('probar').addEventListener('click', async () => {
  $('probar').textContent = 'Probando…';
  mostrar(await chrome.runtime.sendMessage({ accion: 'probar' }));
  $('probar').textContent = 'Probar conexión';
});

$('abrirSac').addEventListener('click', () => chrome.tabs.create({ url: 'https://www.justiciacordoba.gob.ar/JusticiaCordoba/extranet.aspx' }));

iniciar();
