(() => {
  const $app = document.getElementById('app');
  const S = { token: null, user: null, cfg: null, mode: 'openers', lang: window.pickLang() };
  try { S.token = localStorage.getItem('wl_token'); } catch (e) { /* storage blocked */ }

  // ---------- helpers ----------
  const T = (k, vars) => {
    let s = (window.I18N[S.lang] && window.I18N[S.lang][k]) || window.I18N.en[k] || k;
    for (const [a, b] of Object.entries(vars || {})) s = s.replace('{' + a + '}', b);
    return s;
  };
  function setLang(code) {
    if (!window.I18N[code]) return;
    S.lang = code;
    try { localStorage.setItem('wl_lang', code); } catch (e) { /* ignore */ }
    document.documentElement.lang = code;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = T(el.dataset.i18n); });
  }
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
    return el;
  }
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2800);
  }
  async function api(method, path, body) {
    const r = await fetch('/api' + path, {
      method, headers: { 'content-type': 'application/json', ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && S.token) { signOut(); throw new Error('Session expired'); }
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  function button(label, fn, cls) {
    const b = h('button', { class: cls || '', type: 'button' }, label);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { toast(e.message); } finally { b.disabled = false; }
    });
    return b;
  }
  const field = (label, input) => h('div', {}, h('label', {}, label), input);
  const setCredits = (n) => { S.user.credits = n; document.getElementById('credits').textContent = n; };
  function signOut() {
    S.token = null; S.user = null;
    try { localStorage.removeItem('wl_token'); } catch (e) { /* ignore */ }
    location.hash = '#/auth'; route();
  }
  // options: array of strings, or array of [value,label]
  function select(options, value) {
    return h('select', {}, ...options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, l); }));
  }
  const uiLangSelect = (value) => select(Object.entries(window.UI_LANG_NAMES), value);
  const toneOptions = () => S.cfg.tones.map((t) => [t, T('t_' + t)]);

  function readImage(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('JPEG / PNG / WebP'));
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1280, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); };
      img.src = url;
    });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast(T('copied')); } catch (e) { toast(T('copy_fail')); }
  }

  // ---------- views ----------
  function authView() {
    let mode = 'login';
    const wrap = h('div', { class: 'card' });
    const draw = () => {
      const email = h('input', { type: 'email', autocomplete: 'email', required: true });
      const pw = h('input', { type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: 8, required: true });
      const dob = h('input', { type: 'date', required: true, max: new Date().toISOString().slice(0, 10) });
      const terms = h('input', { type: 'checkbox', required: true, style: 'width:auto;margin-right:8px' });
      const err = h('p', { class: 'err' });
      const form = h('form', {}, field(T('email'), email), field(T('password'), pw));
      if (mode === 'register') form.append(field(T('dob'), dob), h('label', { style: 'display:flex;align-items:flex-start' }, terms, h('span', {}, T('terms'))));
      const go = h('button', { type: 'submit' }, mode === 'login' ? T('signin') : T('create'));
      form.append(err, go);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault(); go.disabled = true; err.textContent = '';
        try {
          const body = { email: email.value, password: pw.value };
          if (mode === 'register') { body.birthDate = dob.value; body.acceptTerms = terms.checked; }
          const r = await api('POST', mode === 'login' ? '/login' : '/register', body);
          S.token = r.token; S.user = r.user;
          try { localStorage.setItem('wl_token', r.token); } catch (e) { /* ignore */ }
          if (mode === 'register' && S.lang !== 'en') { S.user = await api('PATCH', '/me', { uiLang: S.lang }); }
          else setLang(S.user.uiLang);
          location.hash = '#/'; route();
        } catch (e) { err.textContent = e.message; go.disabled = false; }
      });
      const langSel = uiLangSelect(S.lang);
      langSel.addEventListener('change', () => { setLang(langSel.value); route(); });
      wrap.replaceChildren(h('h2', {}, mode === 'login' ? T('signin') : T('create')), form,
        h('button', { class: 'ghost', type: 'button', onclick: () => { mode = mode === 'login' ? 'register' : 'login'; draw(); } }, mode === 'login' ? T('new_here') : T('have_acc')),
        h('div', { style: 'margin-top:12px' }, langSel));
    };
    draw();
    return [h('h1', {}, T('hero_title')), h('p', { class: 'muted' }, T('hero_sub')), wrap];
  }

  function writeView() {
    const modes = ['openers', 'replies', 'profile'];
    const tabs = h('div', { class: 'tabs', role: 'tablist' });
    const out = h('div');
    const tone = select(toneOptions(), S.user.tone), lang = select(S.cfg.languages, S.user.language);
    const label = h('label', {}), text = h('textarea', { maxlength: 4000 });
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
    const preview = h('img', { alt: '', style: 'display:none;max-width:160px;border-radius:10px;margin-top:8px' });
    const voiceBox = h('input', { type: 'checkbox', checked: true, style: 'width:auto;margin-right:8px' });
    let image = null;
    file.addEventListener('change', async () => {
      if (!file.files[0]) { image = null; preview.style.display = 'none'; return; }
      try { image = await readImage(file.files[0]); preview.src = image; preview.style.display = 'block'; } catch (e) { toast(e.message); file.value = ''; image = null; }
    });
    const go = button('', async () => {
      out.replaceChildren(h('p', { class: 'muted' }, T('thinking')));
      try {
        const r = await api('POST', '/generate', { mode: S.mode, tone: tone.value, language: lang.value, context: text.value, image, useVoice: voiceBox.checked });
        setCredits(r.credits);
        out.replaceChildren(...r.suggestions.map((s) => h('div', { class: 'copy' }, h('div', {}, s.text),
          s.meaning ? h('div', { class: 'muted', style: 'font-size:.9rem' }, T('meaning') + ': ' + s.meaning) : null,
          s.why ? h('div', { class: 'muted', style: 'font-size:.8rem' }, s.why) : null,
          h('div', { class: 'row', style: 'margin-top:6px' }, button(T('copy'), () => copyText(s.text), 'ghost'), button(T('save'), async () => { await api('POST', '/favorites', { text: s.text }); toast(T('saved_toast')); }, 'ghost')))),
          r.tip ? h('p', { class: 'muted' }, T('tip') + ': ' + r.tip) : null);
      } catch (e) { out.replaceChildren(h('p', { class: 'err' }, e.message)); }
    });
    const drawTabs = () => {
      tabs.replaceChildren(...modes.map((k) => h('button', { role: 'tab', 'aria-selected': String(S.mode === k), onclick: () => { S.mode = k; drawTabs(); } }, T('mode_' + k))));
      label.textContent = T('lbl_' + S.mode); text.placeholder = T('ph_' + S.mode);
      go.textContent = T('go', { n: S.cfg.costs[S.mode] });
    };
    drawTabs();
    return [h('h1', {}, T('write_title')), tabs,
      h('div', { class: 'card' }, h('div', { class: 'row' }, field(T('tone'), tone), field(T('language'), lang)), h('div', {}, label, text),
        field(T('screenshot'), file), preview,
        S.user.voice ? h('label', { style: 'display:flex;align-items:center;color:var(--text)' }, voiceBox, T('use_voice')) : null,
        h('p', { class: 'muted', style: 'font-size:.8rem' }, T('privacy_note')), go),
      out];
  }

  async function savedView() {
    const favs = await api('GET', '/favorites');
    return [h('h1', {}, T('saved_title')), favs.length ? favs.map((f) => h('div', { class: 'copy' }, h('div', {}, f.text),
      h('div', { class: 'row', style: 'margin-top:6px' }, button(T('copy'), () => copyText(f.text), 'ghost'),
        button(T('delete'), async () => { await api('DELETE', '/favorites/' + f.id); route(); }, 'ghost')))) : h('p', { class: 'muted' }, T('saved_empty'))];
  }

  async function creditsView() {
    const led = await api('GET', '/ledger');
    return [h('h1', {}, T('credits_title')),
      h('div', { class: 'card' }, h('p', {}, h('span', { class: 'stat' }, S.user.credits), ' ' + T('credits_left')),
        h('div', { class: 'row' }, S.cfg.packs.map((p) => h('div', {}, h('strong', {}, p.credits), h('div', { class: 'muted' }, p.price + ' EUR'),
          button(T('buy'), async () => { const r = await api('POST', '/billing/checkout', { packId: p.id }); setCredits(r.credits); toast(T('added_test')); route(); }))))),
      h('div', { class: 'card' }, h('h2', {}, T('history')), h('table', {}, ...led.map((l) => h('tr', {}, h('td', {}, new Date(l.at).toLocaleDateString()), h('td', {}, l.reason), h('td', {}, (l.delta > 0 ? '+' : '') + l.delta)))))];
  }

  function settingsView() {
    const tone = select(toneOptions(), S.user.tone), lang = select(S.cfg.languages, S.user.language), ui = uiLangSelect(S.user.uiLang || S.lang);
    const voice = h('textarea', { maxlength: 1500, placeholder: T('voice_ph') });
    voice.value = S.user.voice || '';
    return [h('h1', {}, T('settings_title')),
      h('div', { class: 'card' }, field(T('ui_lang'), ui), field(T('default_tone'), tone), field(T('default_lang'), lang),
        h('h2', { style: 'margin-top:16px' }, T('voice_title')), h('p', { class: 'muted', style: 'font-size:.85rem' }, T('voice_help')), voice,
        button(T('save_btn'), async () => {
          S.user = await api('PATCH', '/me', { tone: tone.value, language: lang.value, uiLang: ui.value, voice: voice.value });
          setLang(S.user.uiLang); toast(T('saved_toast')); route();
        }),
        button(T('signout'), async () => signOut(), 'ghost')),
      h('div', { class: 'card' }, h('h2', {}, T('del_title')), h('p', { class: 'muted' }, T('del_help')),
        button(T('del_btn'), async () => { if (confirm(T('del_confirm'))) { await api('DELETE', '/me'); signOut(); } }, 'ghost'))];
  }

  // ---------- router ----------
  async function route() {
    const hash = location.hash || '#/';
    document.getElementById('nav').hidden = !S.token;
    if (!S.cfg) S.cfg = await fetch('/api/config').then((r) => r.json());
    if (S.token && !S.user) { try { S.user = await api('GET', '/me'); setLang(S.user.uiLang); } catch (e) { return; } }
    setLang(S.lang);
    const b = document.getElementById('banner');
    const modes = Object.entries({ AI: S.cfg.mock.ai, Payments: S.cfg.mock.billing }).filter(([, v]) => v).map(([k]) => k);
    b.hidden = !modes.length; b.textContent = modes.length ? T('banner', { x: modes.join(', ') }) : '';
    if (!S.token) { $app.replaceChildren(...authView()); return; }
    document.getElementById('credits').textContent = S.user.credits;
    let view;
    try {
      if (hash === '#/saved') view = await savedView();
      else if (hash === '#/credits') view = await creditsView();
      else if (hash === '#/settings') view = settingsView();
      else if (hash === '#/auth') { location.hash = '#/'; return; }
      else view = writeView();
    } catch (e) { view = [h('p', { class: 'err' }, e.message)]; }
    $app.replaceChildren(...view);
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
