// Inicio de sesión con OrbytAccount.
// Antes se guardaba como sesión lo que viniera en ?name=&email=&id=, así que cualquiera podía hacerse pasar por
// otra persona. Ahora OrbytAccount devuelve un token firmado (?rtk=) ligado a un `state` de este navegador, el
// servidor lo comprueba (/api/sesion) y abre la sesión en una cookie HttpOnly.
const STATE_KEY = 'studyways_login_state';
const ACCOUNT = 'https://account.erikhub.com/index.html';
// El `state` se guarda en localStorage, que va por dominio: el login empieza y acaba siempre en el mismo sitio.
const HOME = 'https://www.studyways.xyz';
const atHome = () => window.location.origin === HOME || /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);

async function call(method, body) {
    const resp = await fetch('/api/sesion', {
        method,
        credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw Object.assign(new Error(data.error || ('Error ' + resp.status)), { status: resp.status });
    return data;
}

const toUser = (u) => ({ id: String(u.id), name: u.name || 'Usuario' });

export function login() {
    if (!atHome()) {
        window.location.href = HOME + '/index.html?entrar=1';
        return;
    }
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(STATE_KEY, JSON.stringify({ s: state, exp: Date.now() + 30 * 60 * 1000 }));
    const u = new URL(ACCOUNT);
    u.searchParams.set('from', 'studyways');
    u.searchParams.set('state', state);
    window.location.href = u.toString();
}

export async function logout() {
    try { await call('DELETE'); } catch (_) { /* aunque falle, se sale */ }
    window.location.reload();
}

/** Usuario con sesión, null si no hay, o lanza un Error si el enlace de login no es válido. */
export async function currentUser() {
    localStorage.removeItem('studyways_user'); // sesión antigua, ya no vale
    const params = new URLSearchParams(window.location.search);
    const rtk = params.get('rtk');
    if (rtk && !atHome()) {
        // Vuelta de OrbytAccount a otro dominio: se sigue en el que guardó el state.
        window.location.replace(HOME + '/index.html' + window.location.search);
        return new Promise(() => {});
    }
    if (params.get('entrar') === '1') {
        params.delete('entrar');
        const qs = params.toString();
        window.history.replaceState({}, document.title, window.location.pathname + (qs ? '?' + qs : ''));
        try { const u = toUser((await call('GET')).user); return u; } catch (_) { login(); return new Promise(() => {}); }
    }
    const fromLink = rtk || params.get('id') || params.get('error');
    if (fromLink) {
        ['id', 'name', 'email', 'mail', 'verified', 'rtk', 'token', 'state', 'from', 'error'].forEach((k) => params.delete(k));
        const qs = params.toString();
        window.history.replaceState({}, document.title, window.location.pathname + (qs ? '?' + qs : ''));
    }
    if (rtk) {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch (_) { saved = null; }
        localStorage.removeItem(STATE_KEY);
        if (!saved || !saved.s || Date.now() > saved.exp) throw new Error('El inicio de sesión no salió de este navegador o ha caducado. Vuelve a intentarlo.');
        return toUser((await call('POST', { rtk, state: saved.s })).user);
    }
    if (params.get('id') && !rtk) throw new Error('Este enlace de inicio de sesión no es válido. Vuelve a entrar con OrbytAccount.');
    try {
        return toUser((await call('GET')).user);
    } catch (e) {
        if (e.status === 401) return null;
        throw e;
    }
}
