# Integración con el SAC (MarcoPoloNet)

LexHub consulta el SAC del Poder Judicial de Córdoba con pedidos HTTP directos
(`fetch` + `cheerio` para el login). No usa navegador automatizado.

## Archivos
- `lib/sac.js` — sesión (login o cookie `.PROMETEO` pegada), búsqueda de expedientes,
  novedades, cédulas, operaciones y textos de escritos.
- `lib/sacSync.js` — convierte las operaciones del SAC en actuaciones de LexHub.
- `pages/api/sac/*` — sincronización general y por expediente, estado de la sesión,
  guardado de la cookie, actualización de juzgados, expedientes no cargados.
- `pages/sac-sync.js`, `pages/sac-importar.js` — pantallas.

## Sesión
El login del SAC pide un captcha (Cloudflare Turnstile), así que la forma confiable
es pegar la cookie `.PROMETEO` en "Sincronizar SAC". Se guarda en la hoja `Usuarios`
(columna `SESION_SAC`) y el indicador del encabezado verifica cada 4 minutos si sigue viva.

## Endpoints del SAC usados (`/marcopolonet/api/`)
`Novedades/ObtenerExpedientes`, `Novedades/ObtenerCedulas`, `Expedientes/ObtenerExpedientes`,
`Radiografia/ObtenerOperaciones`, `Radiografia/ObtenerTextoOperacion`,
`Radiografia/obtenerMasDatosOperacion`, `ObtenerTextoEscrito`.

## Seguridad
Todas las rutas `/api/sac/*` exigen la sesión de LexHub (ver `middleware.js`) y usan
siempre el usuario de esa sesión, nunca un email enviado por el navegador.
