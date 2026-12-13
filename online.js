/* Unfold online layer.
   The site was first built inside Claude, where it talks to `window.claude`.
   This file provides the same small interface backed by:
     - /api/ai        (Gemini, key kept on the server)
     - Firebase Auth  (Sign in with Google)
     - Firestore      (each student's private data)
     - the browser    (speech and downloads)
   Without sign-in everything still works and is saved on the device. */
(function () {
  const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const st = { cfg: null, app: null, auth: null, fs: null, A: null, F: null, user: null, contact: '' };

  /* ---------- Firebase boot ---------- */
  const boot = (async () => {
    try {
      const r = await fetch('/api/config');
      const j = await r.json();
      st.contact = j.contact || '';
      if (!j.firebase) return;
      const [appM, A, F] = await Promise.all([
        import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')]);
      st.app = appM.initializeApp(j.firebase);
      st.A = A; st.F = F;
      st.auth = A.getAuth(st.app);
      st.fs = F.getFirestore(st.app);
      try { await A.getRedirectResult(st.auth); } catch (e) {}
      await new Promise(ok => { const off = A.onAuthStateChanged(st.auth, u => { st.user = u; off(); ok(); }); });
      A.onAuthStateChanged(st.auth, u => { st.user = u; paint(); });
    } catch (e) { console.warn('Unfold: Firebase not available', e); }
  })();

  /* ---------- AI ---------- */
  const err = (code, message) => Object.assign(new Error(message || code), { code });
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      return { mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] };
    } finally { URL.revokeObjectURL(url); }
  }
  async function callAI(input, opts, json) {
    const prompt = typeof input === 'string' ? input : JSON.stringify(input);
    const images = [];
    for (const f of (opts && opts.images) || []) if (f instanceof Blob) images.push(await shrink(f));
    await boot;
    if (!st.user) { askSignIn(); throw Object.assign(err('signin', 'Sign in to use the AI. It’s free: tap Sign in at the top.'), { user: true }); }
    let token;
    try { token = await st.user.getIdToken(); } catch (e) { throw Object.assign(err('signin', 'Sign in again to use the AI.'), { user: true }); }
    let r;
    try {
      r = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ prompt, images, json: !!json }) });
    } catch (e) { throw err('network', 'No connection'); }
    const j = await r.json().catch(() => ({}));
    if (r.ok && typeof j.left === 'number') showLeft(j.left);
    if (!r.ok && j.code === 'daily_limit') showLeft(0);
    if (!r.ok && j.code === 'signin') askSignIn();
    if (!r.ok) { if (j.code === 'daily_limit' || j.code === 'setup' || j.code === 'signin') throw Object.assign(err(j.code, j.code === 'setup' ? 'The AI isn’t switched on yet. Try the worked examples.' : j.error), { user: true }); throw err(j.code === 'rate_limited' ? 'rate_limited' : 'ai_failed', j.error); }
    return j.text;
  }
  function showLeft(n) {
    try { localStorage.setItem('unfold.aileft', JSON.stringify({ n, d: new Date().toDateString() })); } catch (e) {}
    paintLeft();
  }
  function paintLeft() {
    const go = document.getElementById('go'); if (!go) return;
    let el = document.getElementById('aileft');
    if (!el) { el = document.createElement('p'); el.id = 'aileft'; el.className = 'ainote'; go.insertAdjacentElement('afterend', el); }
    if (!st.auth) { el.hidden = true; return; }
    if (!st.user) { el.hidden = false; el.innerHTML = '<a href="#signup">Sign in</a> to use the AI. It’s free.'; return; }
    let v = null; try { v = JSON.parse(localStorage.getItem('unfold.aileft') || 'null'); } catch (e) {}
    if (v && v.d === new Date().toDateString()) { el.hidden = false; el.textContent = v.n > 0 ? `${v.n} AI request${v.n === 1 ? '' : 's'} left today` : 'You’ve used today’s AI requests. They reset at midnight.'; }
    else el.hidden = true;
  }
  function askSignIn() { try { toast('Sign in to use the AI'); } catch (e) {} }
  const parse = t => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('bad json'); return JSON.parse(t.slice(a, b + 1)); };
  const sample = async (input, opts) => ({ text: await callAI(input, opts, false) });
  sample.json = async (input, opts) => parse(await callAI(input, opts, true));
  sample.limits = async () => ({ images: true });

  /* ---------- storage (Firestore, values stored as JSON text) ---------- */
  const wrap = v => ({ j: JSON.stringify(v) });
  const unwrap = d => { if (!d) return d; if (typeof d.j === 'string') { try { return JSON.parse(d.j); } catch (e) { return null; } } return d; };
  const db = {
    doc(path) {
      const F = st.F, ref = F.doc(st.fs, path);
      return {
        async get() { const s = await F.getDoc(ref); return { exists: s.exists(), data: () => unwrap(s.data()) }; },
        set: v => F.setDoc(ref, wrap(v)),
        delete: () => F.deleteDoc(ref)
      };
    },
    collection(path) {
      const F = st.F;
      return { async get() { const s = await F.getDocs(F.collection(st.fs, path)); return { docs: s.docs.map(d => ({ id: d.id, data: () => unwrap(d.data()) })) }; } };
    }
  };
  const user = { id: async () => (st.user ? st.user.uid : null), name: async () => (st.user ? st.user.displayName || '' : '') };

  /* ---------- speech ---------- */
  const tts = (() => {
    const S = window.speechSynthesis; let cbs = [];
    const emit = state => cbs.forEach(f => { try { f({ state }); } catch (e) {} });
    return {
      speak(text) {
        return new Promise(ok => {
          S.cancel(); const u = new SpeechSynthesisUtterance(text);
          const v = S.getVoices().find(v => /en-GB/i.test(v.lang)) || S.getVoices().find(v => /^en/i.test(v.lang));
          if (v) u.voice = v; u.rate = 1;
          u.onstart = () => emit('speaking'); u.onend = u.onerror = () => { emit('idle'); ok(); };
          S.speak(u);
        });
      },
      stop() { S.cancel(); emit('idle'); },
      onState(f) { cbs.push(f); return () => { cbs = cbs.filter(x => x !== f); }; }
    };
  })();

  /* ---------- downloads ---------- */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename || 'download';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      return { ok: true };
    }
  };

  /* ---------- the interface the site already uses ---------- */
  window.claude = {
    async use(name) {
      if (name === 'sample') return sample;
      if (name === 'downloads') return downloads;
      if (name === 'tts') { if (!('speechSynthesis' in window)) throw err('unavailable'); return tts; }
      await boot;
      if (name === 'user') return st.auth ? user : null;
      if (name === 'db') return st.fs ? db : null;
      throw err('unavailable');
    }
  };

  /* ---------- sign in / out / delete ---------- */
  async function copyLocalToAccount(uid) {
    const base = 'data/users/' + uid + '/';
    const has = await st.F.getDoc(st.F.doc(st.fs, base + 'profile'));
    if (has.exists()) return;
    const jobs = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('unfold.u.') || k === 'unfold.u.errors') continue;
      try { jobs.push(st.F.setDoc(st.F.doc(st.fs, base + k.slice(9)), wrap(JSON.parse(localStorage.getItem(k))))); } catch (e) {}
    }
    try { for (const e of JSON.parse(localStorage.getItem('unfold.u.errors') || '[]')) if (e && e.id) jobs.push(st.F.setDoc(st.F.doc(st.fs, base + 'lists/errors/' + e.id), wrap(e))); } catch (e) {}
    await Promise.all(jobs);
  }
  async function signIn() {
    await boot;
    if (!st.auth) { toast('Sign-in isn’t set up yet.'); return; }
    const p = new st.A.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    try {
      const r = await st.A.signInWithPopup(st.auth, p);
      try { localStorage.setItem('unfold.consent', String(Date.now())); } catch (e) {}
      await copyLocalToAccount(r.user.uid);
      location.reload();
    } catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) return st.A.signInWithRedirect(st.auth, p);
      if (e && e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') toast('Couldn’t sign in. Try again.');
    }
  }
  async function signOut() { await st.A.signOut(st.auth); location.reload(); }
  async function deleteAll() {
    if (!st.user) return;
    if (!confirmBox('Delete your Unfold account and all your saved progress, notes and error log? This can’t be undone.')) return;
    const uid = st.user.uid, F = st.F, base = 'data/users/' + uid;
    try {
      const errs = await F.getDocs(F.collection(st.fs, base + '/lists/errors'));
      await Promise.all(errs.docs.map(d => F.deleteDoc(d.ref)));
      const top = await F.getDocs(F.collection(st.fs, base));
      await Promise.all(top.docs.map(d => F.deleteDoc(d.ref)));
      await F.deleteDoc(F.doc(st.fs, 'reports/' + uid)).catch(() => {});
      for (const k of Object.keys(localStorage)) if (k.startsWith('unfold.')) localStorage.removeItem(k);
      try { await st.user.delete(); }
      catch (e) {
        if (e && e.code === 'auth/requires-recent-login') { await st.A.reauthenticateWithPopup(st.user, new st.A.GoogleAuthProvider()); await st.user.delete(); }
        else throw e;
      }
      alertBox('Your account and data have been deleted.'); location.hash = 'home'; location.reload();
    } catch (e) { toast('Couldn’t delete everything. Try again, or email us.'); console.error(e); }
  }
  const confirmBox = t => window.confirm(t);
  const alertBox = t => window.alert(t);
  function toast(t) { if (typeof window.toast === 'function') return window.toast(t); console.log(t); }

  /* ---------- UI ---------- */
  const css = `
  .acct{position:relative;margin-left:auto;margin-right:12px}
  .acct>button{display:flex;align-items:center;gap:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:999px;padding:6px 12px 6px 6px;font:500 14px Inter,system-ui,sans-serif;cursor:pointer}
  .acct>button.out{padding:8px 14px}
  .acct .av{width:26px;height:26px;border-radius:50%;background:var(--red);color:#fff;display:grid;place-items:center;font-size:13px;font-weight:600;overflow:hidden}
  .acct .av img{width:100%;height:100%;object-fit:cover}
  .acct .dd{position:absolute;right:0;top:calc(100% + 8px);background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:var(--sh);padding:8px;min-width:240px;z-index:60}
  .acct .dd p{margin:6px 10px 10px;font-size:13px;color:var(--muted);overflow-wrap:anywhere}
  .acct .dd a,.acct .dd button{display:block;width:100%;text-align:left;background:none;border:0;padding:10px;border-radius:10px;font:500 14px Inter,system-ui,sans-serif;color:var(--ink);cursor:pointer;text-decoration:none}
  .acct .dd a:hover,.acct .dd button:hover{background:var(--surface)}
  .acct .dd .del{color:var(--red)}
  .sgn{display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:var(--bg);border:1px solid var(--line);border-radius:18px;padding:18px 22px;margin:0 auto 18px;max-width:720px}
  .sgn b{display:block;font-size:16px}.sgn span{color:var(--muted);font-size:14px}
  .gbtn{display:inline-flex;align-items:center;gap:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:12px;padding:11px 16px;font:600 15px Inter,system-ui,sans-serif;cursor:pointer}
  .gbtn:disabled{opacity:.45;cursor:not-allowed}
  .cons{display:flex;gap:10px;align-items:flex-start;font-size:13px;color:var(--muted);margin-top:10px;flex-basis:100%}
  .cons input{margin-top:2px;accent-color:var(--red)}
  .cons a{color:inherit}
  @media(max-width:880px){.acct{margin-right:6px}.acct>button span.nm{display:none}}`;
  const G = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function signBlock(id) {
    return `<div class="sgn" id="${id}"><div><b>Save your progress to your account</b><span>Sign in with Google and your dashboard follows you to any phone or laptop.</span></div>
      <button class="gbtn" data-signin disabled>${G}Sign in with Google</button>
      <label class="cons"><input type="checkbox" data-cons> <span>I’m 18 or over, or my parent or guardian agrees to me using Unfold. I’ve read the <a href="/privacy.html" target="_blank">privacy policy</a>.</span></label></div>`;
  }
  function wire(root) {
    root.querySelectorAll('[data-cons]').forEach(c => {
      const b = c.closest('.sgn').querySelector('[data-signin]');
      try { if (localStorage.getItem('unfold.consent')) { c.checked = true; } } catch (e) {}
      b.disabled = !c.checked; c.onchange = () => { b.disabled = !c.checked; };
      b.onclick = signIn;
    });
  }
  function paint() {
    if (!document.querySelector('#top .wrap')) return;
    let a = document.getElementById('acct');
    if (!st.auth) { if (a) a.remove(); return; }
    if (!a) { a = document.createElement('div'); a.className = 'acct'; a.id = 'acct'; const cta = document.querySelector('#top .cta-top'); cta.parentNode.insertBefore(a, cta); }
    const u = st.user;
    if (u) {
      const ini = esc((u.displayName || u.email || '?').trim()[0].toUpperCase());
      a.innerHTML = `<button aria-haspopup="true" aria-expanded="false"><span class="av">${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : ini}</span><span class="nm">${esc((u.displayName || 'Account').split(' ')[0])}</span></button>
        <div class="dd" hidden><p>Signed in as ${esc(u.email || u.displayName || '')}</p><a href="#me">My dashboard</a><a href="/privacy.html" target="_blank">Privacy policy</a><button data-out>Sign out</button><button class="del" data-del>Delete my account and data</button></div>`;
      const btn = a.querySelector('button'), dd = a.querySelector('.dd');
      btn.onclick = e => { e.stopPropagation(); dd.hidden = !dd.hidden; btn.setAttribute('aria-expanded', !dd.hidden); };
      document.addEventListener('click', () => { dd.hidden = true; });
      a.querySelector('[data-out]').onclick = signOut; a.querySelector('[data-del]').onclick = deleteAll;
      dd.querySelectorAll('a').forEach(x => x.addEventListener('click', () => { dd.hidden = true; }));
    } else {
      a.innerHTML = `<button class="out">Sign in</button>`;
      a.querySelector('button').onclick = () => { location.hash = 'signup'; setTimeout(() => { const s = document.getElementById('sgnSignup'); if (s) s.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60); };
    }
    // sign-in card on the sign-up page
    const wrapS = document.querySelector('#p-signup .wrap');
    let s = document.getElementById('sgnSignup');
    if (u) { if (s) s.remove(); }
    else if (wrapS && !s) { wrapS.insertAdjacentHTML('afterbegin', signBlock('sgnSignup')); wire(wrapS); }
  }

  function addFooterLink() {
    const nav = document.querySelector('footer nav');
    if (nav && !nav.querySelector('[href="/privacy.html"]')) nav.insertAdjacentHTML('beforeend', '<a href="/privacy.html">Privacy</a>');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    addFooterLink();
    boot.then(() => { paint(); paintLeft(); });
  });
})();
