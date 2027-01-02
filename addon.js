'use strict';
(() => {
  // Indirizzo e chiave pubblicabile: sono pubblici, i permessi li decide il server.
  const SERVER = 'https://lvnlbxggezcuedetxvby.supabase.co';
  const KEY = 'sb_publishable_sKoUui4gd2ymVgYp0OydTw_NGft0MTb';
  const by = id => document.getElementById(id);
  let host = 'mflix.local:8080';

  // Il QR dell'app porta indirizzo locale e codice nel frammento, che non viene inviato al sito.
  function scan() {
    const match = /^#invia=((?:\d{1,3}\.){3}\d{1,3}):(\d{4,5}),(\d{8})$/.exec(location.hash);
    if (!match) return;
    history.replaceState(null, '', location.pathname);
    const ip = match[1].split('.').map(Number), port = Number(match[2]);
    if (ip.join('.') !== match[1] || ip.some(n => n > 255) || port < 1024 || port > 65535) return;
    if (!(ip[0] === 10 || ip[0] === 192 && ip[1] === 168 || ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31)) return;
    host = match[1] + ':' + port;
    by('codice').value = match[3];
    by('pronto').hidden = false;
    by('invia').disabled = false;
    by('statoInvio').textContent = '';
  }
  addEventListener('hashchange', scan);
  scan();

  async function ask(path, token, body, signal) {
    const response = await fetch(SERVER + path, {
      method: body ? 'POST' : 'GET',
      headers: {apikey: KEY, ...(token && {Authorization: 'Bearer ' + token}), ...(body && {'Content-Type': 'application/json'})},
      body: body && JSON.stringify(body), signal, credentials: 'omit', cache: 'no-store'
    });
    const data = await response.json().catch(() => null);
    return {ok: response.ok, status: response.status, data};
  }

  // Legge solo la propria riga: non registra il browser come dispositivo e non tocca l'accesso dell'app.
  async function refusal(session, signal) {
    const admin = await ask('/rest/v1/mflix4me_host_admins?select=user_id', session.access_token, null, signal);
    if (!admin.ok) throw Error();
    if (admin.data.length) return '';
    const access = await ask('/rest/v1/mflix_access?select=status,expires_at', session.access_token, null, signal);
    if (!access.ok) throw Error();
    const row = access.data[0];
    if (!row) return 'Per questo account non c’è ancora una richiesta. Puoi farla dalla pagina Add-on di MFlix.';
    if (row.status === 'pending') return 'La tua richiesta è in attesa di approvazione. Potrai inviare il file appena viene approvata.';
    if (row.status === 'suspended') return 'L’uso degli add-on è bloccato. Rivolgiti a chi ti ha dato l’accesso.';
    if (row.status === 'rejected') return 'Richiesta rifiutata. Puoi farne una nuova dalla pagina Add-on di MFlix.';
    if (row.status !== 'active') return 'Accesso non attivo.';
    // L'ora è quella del server, scritta nel permesso appena ricevuto. Senza scadenza l'accesso è illimitato.
    const part = session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const now = JSON.parse(atob(part)).iat * 1000;
    if (row.expires_at && !(Date.parse(row.expires_at) > now)) return 'Il tuo accesso è scaduto. Puoi fare una nuova richiesta dalla pagina Add-on di MFlix.';
    return '';
  }

  by('accesso').onsubmit = async event => {
    event.preventDefault();
    const email = by('email').value.trim(), password = by('password'), status = by('statoAccesso');
    const signal = AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined;
    let token;
    by('entra').disabled = true;
    status.textContent = 'Verifica in corso…';
    try {
      const login = await ask('/auth/v1/token?grant_type=password', null, {email, password: password.value}, signal);
      if (!login.ok) {
        const code = login.data?.error_code;
        status.textContent = login.status === 429 ? 'Troppi tentativi. Riprova tra qualche minuto.'
          : code === 'invalid_credentials' ? 'Email o password non corrette.'
          : code === 'email_not_confirmed' ? 'Questo account non è ancora confermato.'
          : 'Accesso non riuscito. Riprova tra poco.';
        return;
      }
      token = login.data.access_token;
      const reason = await refusal(login.data, signal);
      password.value = '';
      if (reason) { status.textContent = reason; return; }
      status.textContent = '';
      by('chi').textContent = login.data.user?.email || email;
      by('accesso').hidden = true;
      by('invio').hidden = false;
      by('titoloInvio').focus();
    } catch {
      status.textContent = 'Non riesco a verificare l’accesso. Controlla la connessione e riprova.';
    } finally {
      by('entra').disabled = false;
      // Chiude solo questa sessione del browser: l'app resta collegata. Nel browser non si salva nulla.
      if (token) fetch(SERVER + '/auth/v1/logout?scope=local', {method: 'POST', headers: {apikey: KEY, Authorization: 'Bearer ' + token}, credentials: 'omit', keepalive: true}).catch(() => {});
    }
  };

  by('invio').onsubmit = async event => {
    event.preventDefault();
    const file = by('file').files[0], code = by('codice').value.trim(), status = by('statoInvio'), send = by('invia');
    if (!/^\d{8}$/.test(code)) { status.textContent = 'Inserisci le 8 cifre mostrate da MFlix.'; by('codice').focus(); return; }
    if (!file || !/\.(json|zip)$/i.test(file.name)) { status.textContent = 'Scegli un file JSON o ZIP.'; return; }
    const type = file.name.split('.').pop().toLowerCase();
    if (!file.size || file.size > (type === 'zip' ? 131072 : 65536)) { status.textContent = 'File vuoto o troppo grande. Massimo 64 KB per JSON e 128 KB per ZIP.'; return; }
    const job = new AbortController(), timeout = setTimeout(() => job.abort(), 30000);
    const post = (path, body) => fetch('http://' + host + '/' + path, {
      method: 'POST', headers: {'X-MFlix-Code': code, 'Content-Type': 'application/octet-stream'}, body, signal: job.signal,
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', targetAddressSpace: 'local'
    });
    send.disabled = true;
    status.textContent = 'Verifica del codice su MFlix…';
    try {
      let answer = await post('pair', null);
      if (answer.ok) {
        if (await answer.text() !== 'MFlix-ready') throw Error();
        status.textContent = 'Invio in corso…';
        answer = await post(type, file);
        if (answer.ok) { status.textContent = 'File ricevuto. Controlla l’attivazione su MFlix.'; return; }
      }
      if (answer.status === 403) status.textContent = 'Codice errato. Controlla quello mostrato da MFlix.';
      else if (answer.status === 429) status.textContent = 'Troppi tentativi. Riapri l’importazione su MFlix.';
      else if (answer.status === 422) status.textContent = 'File non valido. Controlla il JSON, oppure la password dello ZIP e il file config.json.';
      else throw Error();
    } catch {
      status.textContent = 'Invio non confermato. Controlla che MFlix sia sulla stessa rete e, se usi una VPN, spegnila e riprova. Se il browser blocca il collegamento, usa il QR locale o apri l’indirizzo mostrato da MFlix.';
    } finally {
      clearTimeout(timeout);
      send.disabled = false;
    }
  };
})();
