// /api/sesion  GET: quién soy | POST { rtk, state }: entrar con OrbytAccount | DELETE: salir
const S = require('./_sesion');

module.exports = S.handler(async (req, res) => {
  if (req.method === 'GET') {
    const u = S.requireUser(req);
    return { user: { id: u.id, name: u.name } };
  }
  if (req.method === 'POST') {
    S.requireSameOrigin(req);
    const b = S.body(req);
    const p = S.verifyHandoff(b.rtk, b.state);
    await S.useOnce(p);
    const user = { id: p.sub, name: String(p.name || 'Usuario').slice(0, 80), email: '' };
    S.setSession(res, user);
    return { user: { id: user.id, name: user.name } };
  }
  if (req.method === 'DELETE') {
    S.requireSameOrigin(req);
    S.clearSession(res);
    return { ok: true };
  }
  throw new S.Fallo(405, 'Método no permitido');
});
