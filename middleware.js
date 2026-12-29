// middleware.js
// Toda página y API de LexHub exige una sesión firmada (cookie HttpOnly
// "lexhub_sesion"). El usuario se toma SOLO de esa sesión: la cookie "user"
// que lee el resto del código se reescribe acá con los datos verificados, y
// se agrega el encabezado x-lexhub-email para las APIs. Así no sirve editar
// la cookie en el navegador ni mandar otro email en el pedido.

import { NextResponse } from 'next/server';
import { COOKIE_SESION, verificarSesion } from './lib/sesionToken';

// keepalive se protege con su propio secreto (lo llama un servicio externo)
const PUBLICAS = ['/login', '/api/login', '/api/logout', '/api/health', '/api/sac/keepalive'];

export async function middleware(req) {
  const { pathname } = req.nextUrl;
  if (PUBLICAS.includes(pathname)) return NextResponse.next();

  const sesion = await verificarSesion(req.cookies.get(COOKIE_SESION)?.value);
  if (!sesion) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'No autenticado. Volvé a iniciar sesión.' }, { status: 401 });
    }
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    const res = NextResponse.redirect(url);
    res.cookies.set('user', '', { path: '/', maxAge: 0 });
    return res;
  }

  // Reescribir la cookie "user" del pedido con lo verificado
  const userVerificado = encodeURIComponent(JSON.stringify({ email: sesion.email, rol: sesion.rol, activo: 'SI' }));
  const otras = (req.headers.get('cookie') || '')
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c && !c.startsWith('user='));
  const headers = new Headers(req.headers);
  headers.set('cookie', [...otras, `user=${userVerificado}`].join('; '));
  headers.set('x-lexhub-email', sesion.email);
  headers.set('x-lexhub-rol', sesion.rol);

  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|woff2?|ttf|css|js|map|txt|webmanifest)$).*)'],
};
