// Gives the page saved data, sign-in, guidance and phone reminders.
// The page was first built as a Claude artifact and asks for its services with
// claude.use(name). This file answers those calls with Supabase instead.
(function () {
  'use strict';
  var cfg = window.HUB_CONFIG || {}, CACHE = 'life-hub-docs', $ = function (i) { return document.getElementById(i); };
  if (!cfg.supabaseUrl || !cfg.supabaseKey || !window.supabase) {
    window.claude = { use: function () { return Promise.resolve(null); } };
    return;
  }
  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    db: { schema: 'life_hub' },
    auth: { storageKey: 'life-hub-auth', detectSessionInUrl: false } // other apps share this web origin
  });
  var user = null, rows = null, fresh = false, listeners = [], pending = 0, epoch = 0;

  function fail(e) { var m = e && e.message || String(e); return { code: e && (e.code === '42501' || e.code === 'PGRST116') ? 'invalid_argument' : 'unavailable', message: m }; }
  // Private check-ins are kept under their own collection name.
  function coll(c) { return c.indexOf('data/users/') === 0 ? 'checkins' : c; }
  function cache() { try { localStorage.setItem(CACHE, JSON.stringify({ user: user.id, rows: rows })); } catch (e) { /* storage full or off */ } }

  function snapshot(c) {
    return { metadata: { fromCache: !fresh, hasPendingWrites: pending > 0 }, docs: Object.keys(rows[c] || {}).sort().map(function (id) {
      return { id: id, exists: true, data: function () { return structuredClone(rows[c][id]); } };
    }) };
  }
  function tell(c) { listeners.forEach(function (l) { if (!c || l.c === c) l.next(snapshot(l.c)); }); }

  async function load() {
    if (pending) return;
    var e = epoch, out = {}, from = 0, size = 500;
    for (;;) {
      var r = await sb.from('docs').select('collection,id,data').order('collection').order('id').range(from, from + size - 1);
      if (r.error) throw r.error;
      r.data.forEach(function (d) { (out[d.collection] = out[d.collection] || {})[d.id] = d.data; });
      if (r.data.length < size) break;
      from += size;
    }
    if (pending || e !== epoch) return; // a save happened meanwhile; the next refresh catches up
    var changed = !fresh || JSON.stringify(out) !== JSON.stringify(rows);
    rows = out; fresh = true; cache();
    if (changed) tell();
  }
  function refresh() { if (user && document.visibilityState === 'visible') return load().catch(function (e) { console.warn('Refresh failed', e); }); }

  async function save(c, id, run, apply) {
    pending++; epoch++;
    try { var r = await run(); if (r.error) throw r.error; }
    catch (e) { throw fail(e); }
    finally { pending--; }
    rows[c] = rows[c] || {}; apply(rows[c]); cache(); tell(c);
  }
  function doc(c, id) {
    return {
      id: id,
      set: function (data) { data = structuredClone(data); return save(c, id, function () { return sb.from('docs').upsert({ collection: c, id: id, data: data }, { onConflict: 'owner,collection,id' }); }, function (o) { o[id] = data; }); },
      update: function (part) { part = structuredClone(part); return save(c, id, function () { return sb.rpc('merge_doc', { c: c, i: id, part: part }); }, function (o) { o[id] = Object.assign({}, o[id], part); }); },
      delete: function () { return save(c, id, function () { return sb.from('docs').delete().eq('collection', c).eq('id', id); }, function (o) { delete o[id]; }); }
    };
  }
  var db = { collection: function (name) {
    var c = coll(name);
    return {
      doc: function (id) { return doc(c, id || crypto.randomUUID()); },
      onSnapshot: function (next) { var l = { c: c, next: next }; listeners.push(l); if (rows) queueMicrotask(function () { next(snapshot(c)); }); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; }
    };
  } };

  // ---- sign-in
  function sheet(html) { var d = document.createElement('dialog'); d.innerHTML = '<form>' + html + '</form>'; document.body.appendChild(d); d.addEventListener('close', function () { d.remove(); }); d.showModal(); return d; }
  function signIn() {
    return new Promise(function (done) {
      var d = sheet('<h2>Life operations hub</h2><label>Email<input id="si-email" type="email" autocomplete="username" required></label><label>Password<input id="si-pass" type="password" autocomplete="current-password" required></label><p id="si-err" role="alert"></p><button class="main">Sign in</button>');
      d.addEventListener('cancel', function (e) { e.preventDefault(); });
      d.querySelector('form').onsubmit = async function (e) {
        e.preventDefault(); var b = d.querySelector('button'); b.disabled = true; $('si-err').textContent = '';
        var r = await sb.auth.signInWithPassword({ email: $('si-email').value.trim(), password: $('si-pass').value }).catch(function (x) { return { error: x }; });
        b.disabled = false;
        if (r.error) { $('si-err').textContent = r.error.status === 400 ? 'That email and password don\'t match.' : 'Could not sign in. Check your connection and try again.'; return; }
        d.close(); done(r.data.user);
      };
    });
  }
  async function forget() {
    // Take this device off the reminder list before the session goes.
    try { var s = await pushSub(); if (s) { await sb.from('push_subscriptions').delete().eq('endpoint', s.endpoint); await s.unsubscribe(); } } catch (e) { console.warn(e); }
    await sb.auth.signOut({ scope: 'local' }); try { localStorage.removeItem(CACHE); } catch (e) { /* nothing kept */ } location.reload();
  }
  var ready = (async function () {
    await new Promise(function (r) { document.readyState === 'loading' ? addEventListener('DOMContentLoaded', r) : r(); });
    var s = await sb.auth.getSession(); user = s.data.session ? s.data.session.user : await signIn();
    try { var k = JSON.parse(localStorage.getItem(CACHE)); if (k && k.user === user.id) rows = k.rows; } catch (e) { /* no copy */ }
    $('account').hidden = false; $('account').onclick = account;
    load().catch(function (e) { console.error(e); });
    addEventListener('focus', refresh); addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh); setInterval(refresh, 60000);
    // Not awaited: the page can start from its own copy when offline.
    sb.from('members').select('user_id').maybeSingle().then(function (m) { if (!m.error && !m.data) notMember(); });
  })();
  var warned = false;
  function notMember() { if (warned) return; warned = true; var d = sheet('<h2>No access yet</h2><p>This login works, but it has not been added to the hub.</p><button type="button" class="main">Sign out</button>'); d.querySelector('button').onclick = forget; }
  sb.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT' && user) { user = null; location.reload(); } });

  // ---- phone reminders
  var canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  async function pushSub() { if (!canPush) return null; var r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; }
  function bytes(b64) { var s = atob(b64.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, function (c) { return c.charCodeAt(0); }); }
  async function account() {
    var installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone, ios = /iPhone|iPad/.test(navigator.userAgent), sub = await pushSub();
    var msg = !cfg.vapidPublicKey ? 'Phone reminders are not set up yet.' : sub ? 'Weekday reminders are on for this device.' : ios && !installed ? 'To get reminders on this phone, first add the hub to your Home Screen: tap Share, then Add to Home Screen, and open it from there.' : !canPush ? 'This browser can\'t show reminders.' : 'Get a weekday morning reminder on this device. To-do titles can appear on your lock screen.';
    var offer = cfg.vapidPublicKey && canPush && !(ios && !installed);
    var d = sheet('<h2>Account</h2><p id="ac-who" class="dim"></p><p id="ac-msg" role="status"></p><div class="row">' + (offer ? '<button type="button" class="main" id="ac-push"></button>' : '') + '<button type="button" id="ac-in">Bring in a file</button><input type="file" id="ac-file" accept=".json,application/json" hidden><button type="button" id="ac-out">Sign out</button><button type="button" id="ac-x">Close</button></div>');
    $('ac-who').textContent = 'Signed in as ' + user.email; $('ac-msg').textContent = msg;
    $('ac-x').onclick = function () { d.close(); }; $('ac-out').onclick = forget;
    $('ac-in').onclick = function () { $('ac-file').click(); };
    $('ac-file').onchange = async function () {
      if (!this.files[0]) return; $('ac-in').disabled = true;
      try { var n = await bringIn(await this.files[0].text()); $('ac-msg').textContent = brought(n); }
      catch (e) { console.error(e); $('ac-msg').textContent = e.notBackup ? 'That file is not a hub backup.' : 'The file was not fully loaded. Try again: what is already in is skipped.'; }
      this.value = ''; $('ac-in').disabled = false;
    };
    if (!offer) return;
    $('ac-push').textContent = sub ? 'Turn off reminders' : 'Turn on reminders';
    $('ac-push').onclick = async function () {
      this.disabled = true;
      try {
        if (sub) { var x = await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); if (x.error) throw x.error; await sub.unsubscribe(); $('ac-msg').textContent = 'Reminders are off for this device.'; }
        else {
          if (await Notification.requestPermission() !== 'granted') { $('ac-msg').textContent = 'Your phone is blocking notifications for the hub. Allow them in its settings, then try again.'; return; }
          var reg = await navigator.serviceWorker.ready, s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(cfg.vapidPublicKey) }), j = s.toJSON();
          var r = await sb.from('push_subscriptions').upsert({ endpoint: s.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, { onConflict: 'endpoint' });
          if (r.error) { await s.unsubscribe(); throw r.error; }
          $('ac-msg').textContent = 'Reminders are on for this device.';
        }
        this.remove();
      } catch (e) { console.error(e); $('ac-msg').textContent = 'That did not work. Try again.'; this.disabled = false; }
    };
  }

  function brought(r) {
    var say = [], items = function (n) { return n + (n === 1 ? ' item ' : ' items '); };
    if (r.added) say.push(items(r.added) + 'added.'); if (r.updated) say.push(items(r.updated) + 'updated.');
    if (r.left.length) say.push('Left as they are, because they were changed or removed here: ' + r.left.join('; ') + '.');
    else say.push(say.length ? 'Nothing else was changed.' : 'Everything in that file is already here.');
    return say.join(' ');
  }
  // Adds what a "Download a backup" file holds, never replacing what is here.
  // A file may also carry updates: [{ collection, id, from, to }]. One is applied only
  // while the item still reads as "from" says, so nothing edited here is overwritten.
  async function bringIn(text) {
    var names = ['tasks', 'dates', 'decisions', 'values', 'settings', 'checkins'], b, out = [], n = 0;
    try { b = JSON.parse(text); } catch (e) { b = null; }
    if (!b || !Array.isArray(b.tasks) || !Array.isArray(b.values)) throw { notBackup: true };
    names.forEach(function (c) { (b[c] || []).forEach(function (x) { var d = Object.assign({}, x); delete d.id; if (x.id) out.push({ collection: c, id: x.id, data: d }); }); });
    epoch++; pending++;
    try { for (var i = 0; i < out.length; i += 100) { var r = await sb.from('docs').upsert(out.slice(i, i + 100), { onConflict: 'owner,collection,id', ignoreDuplicates: true }).select('id'); if (r.error) throw r.error; n += r.data.length; } }
    finally { pending--; }
    await load();
    var res = { added: n, updated: 0, left: [] }, same = function (x, y) { return JSON.stringify(x == null || x === '' ? null : x) === JSON.stringify(y == null || y === '' ? null : y); };
    for (const u of Array.isArray(b.updates) ? b.updates : []) {
      const now = (rows[u.collection] || {})[u.id], fits = function (o) { return Object.keys(o).every(function (k) { return same(now[k], o[k]); }); };
      if (!now) { res.left.push(u.to.title || u.from.title || u.id); continue; }
      if (fits(u.to)) continue;
      if (!Object.keys(u.from || {}).length || !fits(u.from)) { res.left.push(now.title || u.id); continue; }
      const d = new Date(), day = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10), part = Object.assign({}, u.to);
      if (u.collection === 'values') Object.assign(part, { updatedAt: day, history: (now.history || []).concat({ at: now.updatedAt || day, title: now.title, body: now.body || '', status: now.status }) });
      await doc(u.collection, u.id).update(part); res.updated++;
    }
    return res;
  }

  // ---- guidance
  async function sample(prompt, o) {
    o = o || {}; var s = await sb.auth.getSession(), res;
    try { res = await fetch(cfg.supabaseUrl + '/functions/v1/hub-ask', { method: 'POST', signal: o.signal, headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey, Authorization: 'Bearer ' + (s.data.session ? s.data.session.access_token : '') }, body: JSON.stringify({ prompt: prompt }) }); }
    catch (e) { throw fail(e); }
    if (!res.ok) throw { code: res.status === 429 || res.status === 529 ? 'rate_limited' : res.status === 403 || res.status === 404 ? 'not_granted' : 'unavailable', message: 'HTTP ' + res.status };
    var rd = res.body.getReader(), dec = new TextDecoder(), text = '';
    try { for (;;) { var c = await rd.read(); if (c.done) break; var delta = dec.decode(c.value, { stream: true }); text += delta; if (o.onText) o.onText({ text: text, delta: delta }); } }
    catch (e) { throw { code: 'unavailable', message: e.message, text: text }; }
    if (!text.trim()) throw { code: 'unavailable', message: 'Empty answer' };
    return { text: text };
  }
  var downloads = { save: async function (f) { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([f.data])); a.download = f.filename; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000); return { status: 'saved' }; } };

  window.claude = { use: async function (name) {
    if (name === 'db') { await ready; return db; }
    if (name === 'user') { await ready; return { id: async function () { return user.id; } }; }
    if (name === 'sample') return cfg.guidance ? sample : null;
    if (name === 'downloads') return downloads;
    return null;
  } };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn(e); });
})();
