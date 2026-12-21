// Sesión de StudyWays (api/_sesion.js). No es una ruta: los archivos que empiezan por _ no se publican.
//
// Antes js/auth.js se fiaba de ?name=&email=&id= de la URL y js/storage.js leía y escribía la Realtime Database
// desde el navegador, así que cualquiera con el id de alguien veía y borraba sus exámenes.
// Ahora OrbytAccount entrega un token firmado de un solo uso (?rtk=, Ed25519, aud "studyways"), este servidor
// lo comprueba con la clave pública y abre una sesión en una cookie HttpOnly. Los datos se leen y escriben aquí
// con la cuenta de servicio (FIREBASE_SERVICE_ACCOUNT del proyecto studyways-8c49b), así que las reglas de la
// base de datos pueden cerrarse del todo (".read": false, ".write": false).
const crypto = require('crypto');
const admin = require('firebase-admin');

const DB_URL = process.env.FIREBASE_DATABASE_URL || 'https://studyways-8c49b-default-rtdb.europe-west1.firebasedatabase.app';
let svc = null;
if (!admin.apps.length) {
  try {
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      svc = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      admin.initializeApp({ credential: admin.credential.cert(svc), databaseURL: DB_URL });
    }
  } catch (e) {
    console.error('Error inicializando firebase-admin:', e.message);
  }
} else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  try { svc = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT); } catch { svc = null; }
}
const db = admin.apps.length ? admin.database() : null;

const ORIGINS = ['https://www.studyways.xyz', 'https://studyways.xyz', 'https://studyways.erikhub.com', ...String(process.env.STUDYWAYS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)];
const COOKIE = '__Host-studyways';
const SESSION_MS = 30 * 24 * 3600e3;
const AUD = 'studyways';
// Clave pública de OrbytAccount (la privada solo está en account.erikhub.com).
const PUBLIC_KEY = crypto.createPublicKey((process.env.STUDYWAYS_HANDOFF_PUBLIC_KEY || `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA5GcJtToe/iA0XDU8MiKGwj8a5lzK24whxEvxiujNK4I=
-----END PUBLIC KEY-----`).replace(/\\n/g, '\n').trim());
const STATE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const TOKEN_RE = /^rh1\.[A-Za-z0-9_-]{1,4000}\.[A-Za-z0-9_-]{1,200}$/;

class Fallo extends Error { constructor(status, message) { super(message); this.status = status; } }

// La cookie se firma con ERIKMAIL_SESSION_SECRET o, si no existe, con una clave derivada de la cuenta de servicio.
function sessionKey() {
  const base = process.env.STUDYWAYS_SESSION_SECRET || (svc && svc.private_key);
  if (!base) throw new Fallo(503, 'StudyWays no está configurado todavía.');
  return crypto.createHash('sha256').update('studyways-sesion-v1\0' + base).digest();
}
const mac = (data) => crypto.createHmac('sha256', sessionKey()).update(data).digest('base64url');

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function readSession(req) {
  const raw = cookies(req)[COOKIE] || '';
  const [data, sig] = raw.split('.');
  if (!data || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac(data));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let s;
  try { s = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { return null; }
  if (!s || typeof s.id !== 'string' || !s.id || !(Number(s.exp) > Date.now())) return null;
  return { id: s.id, name: String(s.name || 'Usuario'), email: String(s.email || '') };
}

function setSession(res, user) {
  const data = Buffer.from(JSON.stringify({ id: user.id, name: user.name, email: user.email, exp: Date.now() + SESSION_MS })).toString('base64url');
  res.setHeader('Set-Cookie', `${COOKIE}=${data}.${mac(data)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_MS / 1000}`);
}
function clearSession(res) { res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`); }

function requireUser(req) {
  const u = readSession(req);
  if (!u) throw new Fallo(401, 'Tu sesión ha caducado. Vuelve a entrar con OrbytAccount.');
  return u;
}

// Las peticiones que cambian algo tienen que venir de la propia web (además de SameSite=Lax).
function requireSameOrigin(req) {
  const origin = String(req.headers.origin || '');
  if (!ORIGINS.includes(origin)) throw new Fallo(403, 'Origen no permitido');
  if (!String(req.headers['content-type'] || '').includes('application/json') && req.method !== 'DELETE') throw new Fallo(415, 'Se esperaba JSON');
}

function verifyHandoff(token, state) {
  if (!TOKEN_RE.test(String(token || ''))) throw new Fallo(400, 'Este enlace de inicio de sesión no es válido.');
  if (!STATE_RE.test(String(state || ''))) throw new Fallo(400, 'El inicio de sesión no salió de este navegador. Vuelve a intentarlo.');
  const [, data, sig] = String(token).split('.');
  let ok = false;
  try { ok = crypto.verify(null, Buffer.from(data), PUBLIC_KEY, Buffer.from(sig, 'base64url')); } catch { ok = false; }
  if (!ok) throw new Fallo(400, 'Este enlace de inicio de sesión no es válido.');
  let p;
  try { p = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { throw new Fallo(400, 'Este enlace de inicio de sesión no es válido.'); }
  if (p.v !== 1 || p.aud !== AUD || !p.sub || !p.jti || typeof p.sub !== 'string' || typeof p.jti !== 'string') throw new Fallo(400, 'Este enlace de inicio de sesión no es válido.');
  if (!(Number(p.exp) > Date.now())) throw new Fallo(400, 'El inicio de sesión ha caducado. Vuelve a intentarlo.');
  const a = Buffer.from(String(p.state || '')), b = Buffer.from(String(state));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Fallo(400, 'El inicio de sesión no salió de este navegador. Vuelve a intentarlo.');
  return p;
}

// Cada token solo sirve una vez.
async function useOnce(p) {
  if (!db) throw new Fallo(503, 'StudyWays no está configurado todavía.');
  const ref = db.ref('_handoff/' + crypto.createHash('sha256').update(p.jti).digest('hex'));
  const r = await ref.transaction((cur) => (cur ? undefined : { exp: Number(p.exp), usado: Date.now() }));
  if (!r.committed) throw new Fallo(400, 'Este enlace de inicio de sesión ya se ha usado.');
}

function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

// Envuelve una ruta: respuestas JSON, sin caché y errores legibles sin detalles internos.
function handler(fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.status(200).json(out === undefined ? { ok: true } : out);
    } catch (e) {
      const status = e instanceof Fallo ? e.status : 500;
      if (status === 500) console.error('[studyways]', e && e.message);
      if (!res.headersSent) res.status(status).json({ error: status === 500 ? 'Error interno. Vuelve a intentarlo.' : e.message });
    }
  };
}

module.exports = { admin, db, Fallo, readSession, setSession, clearSession, requireUser, requireSameOrigin, verifyHandoff, useOnce, body, handler };
