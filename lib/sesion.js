// lib/sesion.js
// Usuario de la sesión verificada por el middleware (nunca del pedido).
export function emailDeSesion(req) {
  return String(req.headers['x-lexhub-email'] || '').trim().toLowerCase();
}
export function rolDeSesion(req) {
  return String(req.headers['x-lexhub-rol'] || '');
}
