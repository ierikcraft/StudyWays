// /api/datos  POST { op, ... }: exámenes, historial, PDFs y Hard Studying de quien tiene la sesión.
// Todo cuelga de users/{id de OrbytAccount} y el id sale de la cookie, nunca de la petición.
const S = require('./_sesion');

const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_JSON = 3 * 1024 * 1024; // Vercel acepta hasta 4,5 MB por petición
const key = (v, name) => {
  const s = String(v == null ? '' : v);
  if (!KEY_RE.test(s)) throw new S.Fallo(400, `${name} no válido`);
  return s;
};
const text = (v, n, def) => (typeof v === 'string' && v.trim() ? v.slice(0, n) : def);
const obj = (v, name) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new S.Fallo(400, `${name} no válido`);
  if (Buffer.byteLength(JSON.stringify(v)) > MAX_JSON) throw new S.Fallo(413, 'Es demasiado grande para guardarlo.');
  return JSON.parse(JSON.stringify(v)); // sin undefined ni prototipos raros
};
const list = (val) => Object.keys(val || {}).map((id) => ({ id, ...val[id] }));

const OPS = {
  async listExams(u) {
    const snap = await u.ref.child('exams').get();
    const data = snap.val() || {};
    const updates = {};
    const exams = Object.keys(data).map((id) => {
      const exam = { id, ...data[id] };
      // Los PDFs viejos se guardaban dentro del examen y ralentizaban la lista: se mueven a exam_pdfs.
      if (exam.pdfs) {
        updates[`exam_pdfs/${id}`] = exam.pdfs;
        updates[`exams/${id}/pdfs`] = null;
        delete exam.pdfs;
      }
      return exam;
    });
    if (Object.keys(updates).length) await u.ref.update(updates);
    return { items: exams };
  },
  async createExam(u, b) {
    const ref = u.ref.child('exams').push();
    const exam = { emoji: text(b.emoji, 16, '📘'), title: text(b.title, 200, 'Nuevo examen'), createdAt: Date.now() };
    await ref.set(exam);
    return { exam: { id: ref.key, ...exam } };
  },
  async deleteExam(u, b) {
    const id = key(b.examId, 'examId');
    await u.ref.update({ [`exams/${id}`]: null, [`sessions/${id}`]: null, [`exam_pdfs/${id}`]: null });
  },
  async saveSession(u, b) {
    const id = key(b.examId, 'examId');
    const ref = u.ref.child(`sessions/${id}`).push();
    const session = { ...obj(b.data, 'data'), id: ref.key, date: new Date().toISOString() };
    await ref.set(session);
    return { session };
  },
  async loadSessions(u, b) {
    const snap = await u.ref.child(`sessions/${key(b.examId, 'examId')}`).get();
    return { items: list(snap.val()) };
  },
  async deleteSession(u, b) {
    await u.ref.child(`sessions/${key(b.examId, 'examId')}/${key(b.sessionId, 'sessionId')}`).remove();
  },
  async clearHistory(u, b) {
    await u.ref.child(`sessions/${key(b.examId, 'examId')}`).remove();
  },
  async savePdf(u, b) {
    const id = key(b.examId, 'examId');
    if (typeof b.value !== 'string' || !b.value) throw new S.Fallo(400, 'Archivo vacío');
    if (b.value.length > MAX_JSON) throw new S.Fallo(413, 'El archivo es demasiado grande para guardarlo en la nube (máx. unos 2 MB).');
    const ref = u.ref.child(`exam_pdfs/${id}`).push();
    const pdf = { name: text(b.name, 200, 'archivo.pdf'), value: b.value, createdAt: Date.now() };
    await ref.set(pdf);
    return { pdf: { id: ref.key, ...pdf } };
  },
  async loadPdfs(u, b) {
    const id = key(b.examId, 'examId');
    let snap = await u.ref.child(`exam_pdfs/${id}`).get();
    if (!snap.exists()) snap = await u.ref.child(`exams/${id}/pdfs`).get();
    return { items: list(snap.val()) };
  },
  async removePdf(u, b) {
    const id = key(b.examId, 'examId'), pdf = key(b.pdfId, 'pdfId');
    await u.ref.update({ [`exam_pdfs/${id}/${pdf}`]: null, [`exams/${id}/pdfs/${pdf}`]: null });
  },
  async saveForced(u, b) {
    await u.ref.child('active_forced_test').set(obj(b.state, 'state'));
  },
  async loadForced(u) {
    const snap = await u.ref.child('active_forced_test').get();
    return { state: snap.val() || null };
  },
  async clearForced(u) {
    await u.ref.child('active_forced_test').remove();
  },
};

module.exports = S.handler(async (req) => {
  if (req.method !== 'POST') throw new S.Fallo(405, 'Método no permitido');
  S.requireSameOrigin(req);
  const user = S.requireUser(req);
  if (!S.db) throw new S.Fallo(503, 'StudyWays no está configurado todavía.');
  if (!KEY_RE.test(user.id)) throw new S.Fallo(400, 'Cuenta no válida');
  const b = S.body(req);
  const op = typeof b.op === 'string' && Object.hasOwn(OPS, b.op) ? OPS[b.op] : null;
  if (!op) throw new S.Fallo(400, 'Operación desconocida');
  return op({ id: user.id, ref: S.db.ref(`users/${user.id}`) }, b);
});
