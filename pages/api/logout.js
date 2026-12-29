// pages/api/logout.js
// Cierra la sesión borrando las cookies.
export default function handler(req, res) {
  res.setHeader('Set-Cookie', [
    'lexhub_sesion=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
    'user=; Path=/; Max-Age=0; SameSite=Lax',
  ]);
  return res.status(200).json({ success: true });
}
