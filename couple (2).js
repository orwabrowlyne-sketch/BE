// B&E: sign-in, her/his roles, cycle sync and private chat (Supabase). Setup: chat-setup.sql
const { SUPABASE_URL = '', SUPABASE_KEY = '' } = window.BE_CONFIG || {}; // set in config.js

(() => {
  const problem = !window.BE_CONFIG ? 'config.js is missing from the site.'
    : !SUPABASE_URL.startsWith('https://') ? 'The project URL in config.js is missing.'
    : /PASTE|^$/.test(SUPABASE_KEY) ? 'The key in config.js is not pasted yet.'
    : !window.supabase ? 'The chat library did not load. Check your internet.' : '';
  // The sign-in is kept only while the app is open, so every new start asks for email and password
  const sb = problem ? null : supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storage: sessionStorage } });
  let me = null, role = null, channel = null, timer, lastAlbum = null;
  const seen = new Map();
  const origStore = window.store, origRender = window.render, origOpenDay = window.openDay, viaWhatsApp = window.send;

  document.head.append(Object.assign(document.createElement('style'), { textContent: `
#chatBox{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;background:#f7f2fc;color:#2c1542}
.ctop{display:flex;align-items:center;gap:.6rem;background:#6b2fa0;color:#fff;padding:calc(.7rem + env(safe-area-inset-top)) 1rem .7rem}
.ctop b{flex:1}.ctop small{opacity:.8}
.ctop button{margin:0;padding:.3rem .8rem;background:#ffffff30}
#cList{flex:1;overflow-y:auto;padding:1rem;display:flex;flex-direction:column;gap:.4rem}
.msg{max-width:78%;padding:.5rem .75rem;border-radius:18px 18px 18px 4px;background:#fff;white-space:pre-wrap;overflow-wrap:anywhere;align-self:flex-start}
.msg.me{align-self:flex-end;background:#6b2fa0;color:#fff;border-radius:18px 18px 4px 18px}
.msg small{display:block;text-align:right;font-size:.7rem;opacity:.7}
.cbar{display:flex;gap:.4rem;align-items:flex-end;padding:.6rem .8rem calc(.6rem + env(safe-area-inset-bottom))}
.cbar textarea{resize:none;max-height:7rem;border-radius:22px}
.cbar button{margin:0;width:3rem;height:3rem;padding:0;border-radius:50%;flex:none}
@media (prefers-color-scheme:dark){#chatBox{background:#17101f;color:#efe4fa}.msg{background:#2d2140}}` }));
  document.body.append(Object.assign(document.createElement('div'), { id: 'chatBox', hidden: true, innerHTML: `
<div class="ctop"><button id="cBack" aria-label="Back">‹</button><b>💜 Our chat</b><small id="cState"></small></div>
<div id="cList" aria-live="polite"></div>
<div class="cbar"><textarea id="cText" rows="1" maxlength="2000" aria-label="Message" placeholder="Type a message"></textarea><button id="cSend" aria-label="Send">➤</button></div>` }));

  const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const grow = () => { const t = $('cText'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 112) + 'px'; };

  // ---------- chat ----------
  function draw(m) {
    let box = seen.get(m.id);
    if (!box) {
      box = document.createElement('div');
      box.append(document.createTextNode(m.body), document.createElement('small'));
      seen.set(m.id, box);
      $('cList').append(box);
    }
    box.className = 'msg' + (m.sender === me ? ' me' : '');
    box.lastChild.textContent = clock(m.created_at) + (m.sender === me ? (m.read_at ? ' ✓✓' : ' ✓') : '');
    $('cList').scrollTop = $('cList').scrollHeight;
  }
  const markRead = () => sb.from('messages').update({ read_at: new Date().toISOString() }).is('read_at', null).neq('sender', me).then(() => {});
  async function unread() {
    const { count } = await sb.from('messages').select('id', { count: 'exact', head: true }).is('read_at', null).neq('sender', me);
    $('openChat').textContent = count ? `Open our chat (${count} new)` : 'Open our chat';
  }
  async function openChat() {
    $('chatBox').hidden = false;
    const { data: rows, error } = await sb.from('messages').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) { $('cState').textContent = 'offline'; return; }
    rows.reverse().forEach(draw);
    markRead();
  }
  async function send() {
    const body = $('cText').value.trim();
    if (!body) return;
    $('cText').value = ''; grow();
    const { data: m, error } = await sb.from('messages').insert({ body }).select().single();
    if (error) { $('cText').value = body; return alert('Message not sent: ' + error.message); }
    draw(m);
  }

  // ---------- her cycle, synced so he can see it ----------
  const stripNotes = days => Object.fromEntries(Object.entries(days || {}).map(([k, { notes, ...v }]) => [k, v]));
  async function push() {
    if (role !== 'her' || !data?.days) return;
    const { error } = await sb.from('cycle').upsert({ id: 1, data: { name: data.name, cycle: data.cycle, len: data.len, days: stripNotes(data.days) }, updated_at: new Date().toISOString() });
    if (error) console.warn('Sync failed:', error.message);
  }
  const pushSoon = () => { clearTimeout(timer); timer = setTimeout(push, 800); };
  async function pull() {
    const r = await sb.from('cycle').select('data').eq('id', 1).maybeSingle();
    return r.error ? null : (r.data?.data || {});
  }
  const apply = c => { data = { photos: [], ...(data || {}), name: c.name || '', cycle: c.cycle || 28, len: c.len || 5, days: c.days || {}, pin: '' }; };

  // The album link is shared: whoever saves it, the other phone gets it too
  const saveAlbum = () => {
    if (!me || !data?.album || data.album === lastAlbum) return;
    lastAlbum = data.album;
    sb.from('shared').upsert({ id: 1, album: data.album, updated_at: new Date().toISOString() }).then(({ error }) => { if (error) lastAlbum = null; });
  };
  window.store = () => { origStore(); if (role === 'her') pushSoon(); saveAlbum(); };
  window.render = () => {
    origRender();
    if (role !== 'him') return;
    const t = data.days[iso(new Date())] || {};
    $('hello').textContent = `${data.name || 'Her'}’s cycle, shared with you 💜` + (t.period ? ' She is on her period today.' : '') + (t.mood ? ` Mood today: ${t.mood}.` : '');
  };
  window.openDay = day => {
    if (role !== 'him') return origOpenDay(day);
    const d = data.days[day] || {};
    alert([nice(day), d.period ? 'Period day' : 'Not a period day', d.flow && 'Flow: ' + d.flow, d.cramps && 'Cramps: ' + d.cramps, d.mood && 'Mood: ' + d.mood].filter(Boolean).join('\n'));
  };
  // Hugs, kisses and “I miss you” go straight into the chat
  window.send = text => {
    if (!me) return viaWhatsApp(text);
    if (!confirm('Send this?\n\n' + text)) return;
    sb.from('messages').insert({ body: text }).then(({ error }) => alert(error ? 'Not sent: ' + error.message : 'Sent 💜'));
  };

  // ---------- live updates ----------
  function listen() {
    if (channel) return;
    channel = sb.channel('be')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => {
        if ($('chatBox').hidden) unread(); else { draw(p.new); markRead(); }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, p => { if (seen.has(p.new.id)) draw(p.new); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cycle' }, p => { if (role === 'him' && p.new?.data) { apply(p.new.data); render(); } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shared' }, p => {
        const a = p.new?.album;
        if (a && data) { lastAlbum = a; data.album = a; origStore(); }
      })
      .subscribe(s => { $('cState').textContent = s === 'SUBSCRIBED' ? 'online' : 'connecting…'; });
  }

  // ---------- start-up ----------
  async function enter() {
    const { data: p, error } = await sb.from('profiles').select('role').eq('id', me).maybeSingle();
    role = error ? localStorage.getItem('be-role') : p?.role;
    if (!role) {
      $('gateErr').textContent = error ? 'Could not load your account: ' + error.message : 'This account has no role yet. Run the ROLES step in chat-setup.sql.';
      return show('gate');
    }
    localStorage.setItem('be-role', role);
    $('who').value = role; $('who').hidden = true; sayLove();
    if (role === 'him') {
      ['feel', 'edit'].forEach(id => $(id).closest('section').hidden = true);
      $('share').hidden = true;
      const c = await pull();
      if (c || !data) apply(c || {});
    } else {
      $('wipe').onclick = async () => {
        if (!confirm('Delete all your records from this phone and the online copy? This cannot be undone.')) return;
        await sb.from('cycle').upsert({ id: 1, data: {} });
        localStorage.removeItem('be-data'); location.reload();
      };
      $('forgot').onclick = async () => {
        if (!confirm('This clears this phone and signs you out. Your online copy returns when you sign in again. Continue?')) return;
        await sb.auth.signOut(); localStorage.removeItem('be-data'); location.reload();
      };
      if (!data) { const c = await pull(); if (c?.days) { apply(c); origStore(); } } else pushSoon();
    }
    const a = await sb.from('shared').select('album').eq('id', 1).maybeSingle();
    if (a.data?.album) { lastAlbum = a.data.album; if (data && data.album !== lastAlbum) { data.album = lastAlbum; origStore(); } }
    else saveAlbum();
    start(); listen(); unread();
  }
  async function boot() {
    const { data: s } = await sb.auth.getSession();
    me = s.session?.user.id || null;
    // A fresh start of the app needs a fresh sign-in when the lock is on
    if (me && strictOn() && !sessionStorage.getItem('be-ok')) { await sb.auth.signOut(); me = null; }
    if (me) enter(); else show('gate');
  }

  $('enter').onclick = async () => {
    if (!sb) return;
    $('gateErr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: $('mailIn').value.trim(), password: $('codeIn').value });
    if (error) return $('gateErr').textContent = 'Could not sign in. Check your email and password.';
    $('codeIn').value = '';
    sessionStorage.setItem('be-ok', '1');
    boot();
  };
  $('signOut').onclick = async () => {
    if (!confirm('Sign out of B&E on this phone?')) return;
    if (role === 'him' && data) { data.days = {}; origStore(); }
    await sb.auth.signOut();
    location.reload();
  };
  $('albumEdit').onclick = () => {
    const link = (prompt('Paste our shared album link', data.album || '') || '').trim();
    if (!link) return;
    if (!/^https:\/\/(photos\.app\.goo\.gl|photos\.google\.com)\//.test(link)) return alert('That is not a Google Photos link.');
    data.album = link; store(); alert('Saved for both of you 💜');
  };
  $('openChat').onclick = openChat;
  $('cBack').onclick = () => { $('chatBox').hidden = true; unread(); };
  $('cSend').onclick = send;
  $('cText').oninput = grow;
  $('cText').onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer:fine)').matches) { e.preventDefault(); send(); }
  };
  addEventListener('online', push);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && data?.pin) $('chatBox').hidden = true; // the PIN lock also covers the chat
  });

  // Lock: ask for email and password again whenever the app is left
  const strictOn = () => true; // sign-in is always required
  function lockOut() {
    $('chatBox').hidden = true; show('gate');
    sb.auth.signOut().finally(() => location.reload());
  }
  document.addEventListener('click', e => { if (e.target.closest('#album, #chat')) picking = true; }); // opening other apps is not “leaving”
  document.addEventListener('visibilitychange', () => {
    if (!me || !strictOn() || picking) return;
    if (document.hidden) sessionStorage.removeItem('be-ok');
    else if (!sessionStorage.getItem('be-ok')) lockOut();
  });

  if (sb) boot();
  else { show('gate'); $('gateErr').textContent = 'Not connected: ' + problem; }
})();
