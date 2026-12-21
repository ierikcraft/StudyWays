// Los exámenes en la nube se guardan a través de /api/datos, que usa la sesión del servidor. Antes se escribía
// la Realtime Database desde aquí con el id de la URL y cualquiera podía leer o borrar lo de otra persona.
// Los exámenes locales (localStorage) siguen igual.
async function remote(op, args = {}) {
    const resp = await fetch('/api/datos', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op, ...args })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw Object.assign(new Error(data.error || ('Error ' + resp.status)), { status: resp.status });
    return data;
}

function safeJsonParse(str, fallback) {
    if (!str) return fallback;
    try {
        return JSON.parse(str);
    } catch (e) {
        console.warn('Error parsing JSON from storage:', e);
        return fallback;
    }
}

function ensureArg(arg, name) { if (!arg) throw new Error(`${name} is required`); }
function examsKey(uid) { return `studyways_exams_${uid}`; }
function sessionsKey(uid, examId) { return `studyways_sessions_${uid}_${examId}`; }

function readLocalExams(uid) {
    const raw = localStorage.getItem(examsKey(uid));
    return safeJsonParse(raw, []);
}
function writeLocalExams(uid, arr) { localStorage.setItem(examsKey(uid), JSON.stringify(arr)); }

export async function listExams(uid) {
    ensureArg(uid, 'uid');
    const localExams = readLocalExams(uid).map(e => ({ ...e, isLocal: true }));

    let fbExams = [];
    try {
        const { items } = await remote('listExams');
        fbExams = items.map(exam => ({ ...exam, isLocal: false }));
    } catch (err) {
        console.error("Error fetching exams from Firebase:", err);
    }

    const combined = [...localExams, ...fbExams];
    
    const unique = [];
    const seen = new Set();
    for (const exam of combined) {
        if (!seen.has(exam.id)) {
            seen.add(exam.id);
            unique.push(exam);
        }
    }
    
    unique.sort((a, b) => b.createdAt - a.createdAt);
    return unique;
}

export async function createExam(uid, { emoji = '📘', title = 'Nuevo examen' } = {}) {
    ensureArg(uid, 'uid');

    const { exam } = await remote('createExam', { emoji, title });
    return { ...exam, isLocal: false };
}

export async function deleteExam(uid, examId) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');

    const exams = readLocalExams(uid);
    const localExam = exams.find(e => String(e.id) === String(examId));

    if (localExam) {
        // Delete local
        const filtered = exams.filter(e => String(e.id) !== String(examId));
        writeLocalExams(uid, filtered);
        localStorage.removeItem(sessionsKey(uid, examId));
    } else {
        await remote('deleteExam', { examId });
    }
}

export async function saveSession(uid, examId, data) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));

    const id = String(Date.now());
    const session = { id, date: new Date().toISOString(), ...data };

    if (isLocal) {
        const key = sessionsKey(uid, examId);
        const raw = localStorage.getItem(key);
        const obj = safeJsonParse(raw, {});
        obj[session.id] = session;
        localStorage.setItem(key, JSON.stringify(obj));
    } else {
        const saved = await remote('saveSession', { examId, data });
        return saved.session;
    }

    return session;
}

export async function loadSessions(uid, examId) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));

    let localSessions = [];
    if (isLocal) {
        const raw = localStorage.getItem(sessionsKey(uid, examId));
        if (raw) {
            const obj = safeJsonParse(raw, {});
            localSessions = Object.entries(obj).map(([id, s]) => ({ id, ...s, isLocal: true }));
        }
    }

    let fbSessions = [];
    if (!isLocal) {
        try {
            const { items } = await remote('loadSessions', { examId });
            fbSessions = items.map(s => ({ ...s, isLocal: false }));
        } catch (err) {
            console.error("Error fetching sessions from Firebase:", err);
        }
    }

    const combined = [...localSessions, ...fbSessions];
    combined.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return combined;
}

export async function deleteSession(uid, examId, sessionId) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');
    ensureArg(sessionId, 'sessionId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));

    if (isLocal) {
        const key = sessionsKey(uid, examId);
        const raw = localStorage.getItem(key);
        if (raw) {
            const obj = safeJsonParse(raw, {});
            delete obj[sessionId];
            localStorage.setItem(key, JSON.stringify(obj));
        }
    } else {
        await remote('deleteSession', { examId, sessionId });
    }
}

export async function clearHistory(uid, examId) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));
    if (isLocal) {
        localStorage.removeItem(sessionsKey(uid, examId));
    } else {
        await remote('clearHistory', { examId });
    }
}

export async function deleteAllExams(uid) {
    ensureArg(uid, 'uid');
    const exams = readLocalExams(uid);
    for (const e of exams) {
        try { localStorage.removeItem(sessionsKey(uid, e.id)); } catch (_) { }
    }
    localStorage.removeItem(examsKey(uid));
}

export async function savePdfToExam(uid, examId, pdfName, base64) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));
    if (isLocal) {
        console.warn("Saving PDF to local exam might exceed localStorage quota.");
        return null;
    }

    const { pdf } = await remote('savePdf', { examId, name: pdfName, value: base64 });
    return pdf;
}

export async function loadPdfsForExam(uid, examId) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));
    if (isLocal) return [];

    let pdfs = [];
    try {
        pdfs = (await remote('loadPdfs', { examId })).items;
    } catch (err) {
        console.error("Error fetching pdfs from Firebase:", err);
    }
    return pdfs;
}

export async function removePdfFromExam(uid, examId, pdfId) {
    ensureArg(uid, 'uid');
    ensureArg(examId, 'examId');
    ensureArg(pdfId, 'pdfId');

    const isLocal = readLocalExams(uid).some(e => String(e.id) === String(examId));
    if (isLocal) return;

    await remote('removePdf', { examId, pdfId });
}


// --- Forced Test (Hard Studying) Cloud Persistence ---
function forcedTestKey(uid) { return `studyways_forced_test_${uid}`; }

export async function saveForcedTest(uid, testState) {
    ensureArg(uid, 'uid');
    const enriched = { ...testState, lastUpdatedAt: Date.now() };
    try {
        localStorage.setItem(forcedTestKey(uid), JSON.stringify(enriched));
    } catch (e) {
        console.warn('LocalStorage error saving forced test:', e);
    }

    try {
        await remote('saveForced', { state: enriched });
    } catch (err) {
        console.error('Error saving forced test to Firebase:', err);
    }
}

export async function loadForcedTest(uid) {
    ensureArg(uid, 'uid');
    let cloudState = null;
    try {
        cloudState = (await remote('loadForced')).state;
    } catch (err) {
        console.error('Error loading forced test from Firebase:', err);
    }

    const localRaw = localStorage.getItem(forcedTestKey(uid));
    const localState = safeJsonParse(localRaw, null);

    if (cloudState && localState) {
        return (cloudState.lastUpdatedAt || 0) >= (localState.lastUpdatedAt || 0) ? cloudState : localState;
    }
    return cloudState || localState;
}

export async function clearForcedTest(uid) {
    ensureArg(uid, 'uid');
    localStorage.removeItem(forcedTestKey(uid));
    try {
        await remote('clearForced');
    } catch (err) {
        console.error('Error removing forced test from Firebase:', err);
    }
}
