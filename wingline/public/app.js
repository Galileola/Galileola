(() => {
  const $app = document.getElementById('app');
  // The session is an httpOnly cookie the page cannot read: S.user says whether we are signed in.
  const S = { user: null, checked: false, cfg: null, mode: 'openers', lang: window.pickLang() };

  // ---------- helpers ----------
  const has = (k) => Boolean((window.I18N[S.lang] && window.I18N[S.lang][k]) || window.I18N.en[k]);
  const T = (k, vars) => {
    let s = (window.I18N[S.lang] && window.I18N[S.lang][k]) || window.I18N.en[k] || k;
    for (const [a, b] of Object.entries(vars || {})) s = s.replace('{' + a + '}', b);
    return s;
  };
  function setLang(code) {
    if (!Object.hasOwn(window.I18N, code)) return;
    S.lang = code;
    try { localStorage.setItem('fl_lang', code); } catch (e) { /* ignore */ }
    document.documentElement.lang = code;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = T(el.dataset.i18n); });
  }
  // DOM builder: text is always set as text, never as HTML. No inline styles (the CSP blocks them): use classes.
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
  let toastTimer = null;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }
  // x-flirtuoso marks requests from this page; the server refuses changing requests without it (CSRF).
  const HEADERS = { 'content-type': 'application/json', 'x-flirtuoso': '1' };
  async function api(method, path, body) {
    let r;
    try {
      r = await fetch('/api' + path, { method, headers: HEADERS, body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw new Error(T('e_network')); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && S.user) { signOut(false); throw new Error(T('e_not_signed_in')); }
    if (!r.ok) throw Object.assign(new Error(j.code && has('e_' + j.code) ? T('e_' + j.code) : j.error || T('e_server')), { status: r.status });
    return j;
  }
  // The signed-in user, or null when signed out.
  async function whoami() {
    try { return await api('GET', '/me'); } catch (e) { if (e.status === 401) return null; throw e; }
  }
  // Older versions (when the app was called Wingline) kept the token in localStorage, where any
  // script on the page could read it.
  // Move it into the httpOnly cookie once, then forget it.
  async function adoptOldToken() {
    let old = null;
    try { old = localStorage.getItem('wl_token'); } catch (e) { return; }
    if (!old) return;
    try {
      const r = await fetch('/api/session/cookie', { method: 'POST', headers: { ...HEADERS, authorization: 'Bearer ' + old } });
      if (!r.ok && r.status !== 401) return; // try again next time
    } catch (e) { return; }
    try { localStorage.removeItem('wl_token'); } catch (e) { /* ignore */ }
  }
  function button(label, fn, cls) {
    const b = h('button', { class: cls || '', type: 'button' }, label);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { toast(e.message); } finally { b.disabled = false; }
    });
    return b;
  }
  let fieldId = 0;
  const field = (label, input) => { if (!input.id) input.id = 'f' + ++fieldId; return h('div', {}, h('label', { for: input.id }, label), input); };
  const setCredits = (n) => { S.user.credits = n; document.getElementById('credits').textContent = n; };
  // Go to a page. Setting the same hash fires no hashchange, so render directly in that case.
  // replace: leave no history entry (used after opening an email link, so its token is not kept).
  const go = (hash, replace) => {
    if (replace) { history.replaceState(null, '', hash); route(); } else if (location.hash === hash) route(); else location.hash = hash;
  };
  async function signOut(tellServer = true) {
    if (tellServer) await fetch('/api/logout', { method: 'POST', headers: HEADERS }).catch(() => {});
    S.user = null;
    go('#/');
  }
  function signedIn(user, message) {
    S.user = user;
    setLang(user.uiLang);
    if (message) toast(message);
    go('#/', true);
  }
  const pwInput = (autocomplete) => h('input', { type: 'password', autocomplete, minlength: 8, maxlength: 200, required: true });
  // A form whose submit button is disabled while it runs and which shows errors under the fields.
  function form(fields, label, onSubmit) {
    const err = h('p', { class: 'err', role: 'alert' });
    const submit = h('button', { type: 'submit' }, label);
    const f = h('form', {}, fields, err, submit);
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault(); submit.disabled = true; err.textContent = '';
      try { await onSubmit(); } catch (e) { err.textContent = e.message; }
      submit.disabled = false;
    });
    return f;
  }
  // options: array of strings, or array of [value,label]
  function select(options, value) {
    return h('select', {}, ...options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, l); }));
  }
  const uiLangSelect = (value) => select(Object.entries(window.UI_LANG_NAMES), value);
  const toneOptions = () => S.cfg.tones.map((t) => [t, T('t_' + t)]);
  const money = (n) => new Intl.NumberFormat(S.lang, { style: 'currency', currency: 'EUR' }).format(n);
  function reasonLabel(reason) {
    const s = String(reason || '');
    if (s === 'signup bonus') return T('r_signup');
    if (s.startsWith('mock purchase')) return T('r_purchase');
    const refund = s.startsWith('refund: ');
    const mode = refund ? s.slice(8) : s;
    const label = ['openers', 'replies', 'profile'].includes(mode) ? T('mode_' + mode) : mode;
    return refund ? T('r_refund') + ': ' + label : label;
  }

  // Any image the browser can open (including iPhone HEIC in Safari) becomes a JPEG of at most 1280 px.
  function readImage(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error(T('e_image')));
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1280, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // transparent PNGs would turn black
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(T('e_image'))); };
      img.src = url;
    });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast(T('copied')); } catch (e) { toast(T('copy_fail')); }
  }

  // ---------- views ----------
  function authView(start = 'login') {
    let mode = start, sentTo = '';
    const wrap = h('div', { class: 'card' });
    const toggle = (to) => h('button', { class: 'ghost', type: 'button', onclick: () => { mode = to; draw(); } }, to === 'login' ? T('have_acc') : T('new_here'));
    const draw = () => {
      if (mode === 'sent') {
        wrap.replaceChildren(h('h2', {}, T('check_title')), h('p', {}, T('check_body', { email: sentTo })), h('p', { class: 'muted note' }, T('check_help')), toggle('login'));
        return;
      }
      const email = h('input', { type: 'email', autocomplete: 'email', required: true, maxlength: 120 });
      const pw = pwInput(mode === 'login' ? 'current-password' : 'new-password');
      const dob = h('input', { type: 'date', required: true, max: new Date().toISOString().slice(0, 10) });
      const terms = h('input', { type: 'checkbox', required: true });
      const fields = [field(T('email'), email), field(T('password'), pw)];
      if (mode === 'register') {
        fields.push(field(T('dob'), dob), h('label', { class: 'check' }, terms, h('span', {}, T('terms'))),
          h('p', { class: 'note' }, h('a', { href: '/terms.html', target: '_blank', rel: 'noopener' }, T('terms_link')), ' · ',
            h('a', { href: '/privacy.html', target: '_blank', rel: 'noopener' }, T('privacy_link'))));
      }
      const f = form(fields, mode === 'login' ? T('signin') : T('create'), async () => {
        if (mode === 'login') {
          const r = await api('POST', '/login', { email: email.value, password: pw.value });
          signedIn(r.user);
        } else {
          await api('POST', '/register', { email: email.value, password: pw.value, birthDate: dob.value, acceptTerms: terms.checked, uiLang: S.lang });
          sentTo = email.value.trim(); mode = 'sent'; draw();
        }
      });
      const langSel = uiLangSelect(S.lang);
      langSel.setAttribute('aria-label', T('ui_lang'));
      langSel.addEventListener('change', () => { setLang(langSel.value); route(); });
      wrap.replaceChildren(h('h2', {}, mode === 'login' ? T('signin') : T('create')), f,
        mode === 'login' ? h('p', { class: 'note' }, h('a', { href: '#/forgot' }, T('forgot_link'))) : null,
        toggle(mode === 'login' ? 'register' : 'login'), h('div', { class: 'mt' }, langSel));
    };
    draw();
    return [h('h1', {}, T('hero_title')), h('p', { class: 'muted' }, T('hero_sub')), wrap];
  }

  // Front page for visitors who are not signed in: what Flirtuoso does, an example, and the way in.
  function landingView() {
    const c = S.cfg;
    const langs = c.languages.length;
    const cta = (cls) => h('a', { class: 'btn ' + (cls || ''), href: '#/signup' }, T('l_cta'));
    const langSel = uiLangSelect(S.lang);
    langSel.setAttribute('aria-label', T('ui_lang'));
    langSel.addEventListener('change', () => { setLang(langSel.value); route(); });
    const bubble = (key, tone) => h('div', { class: 'bubble me' }, h('span', { class: 'chip tone' }, T('t_' + tone)), h('p', {}, T(key)));
    const demo = h('div', { class: 'demo', 'aria-label': T('l_demo_note') },
      h('p', { class: 'demo-label' }, T('l_profile')),
      h('p', { class: 'bubble them' }, T('l_demo_bio')),
      bubble('l_demo_1', 'flirty'), bubble('l_demo_2', 'witty'), bubble('l_demo_3', 'funny'),
      h('p', { class: 'muted note' }, T('l_demo_note')));
    const card = (title, text, n) => h('div', { class: 'card feat' }, n ? h('span', { class: 'step' }, String(n)) : null, h('h3', {}, title), h('p', { class: 'muted' }, text));
    const section = (title, ...kids) => h('section', { class: 'lsec' }, h('h2', {}, title), ...kids);
    return [
      h('section', { class: 'hero' },
        h('div', { class: 'hero-text' },
          h('p', { class: 'eyebrow' }, T('l_eyebrow')),
          h('h1', {}, T('l_title')),
          h('p', { class: 'lead' }, T('l_sub')),
          h('div', { class: 'cta-row' }, cta('big'), h('a', { class: 'btn ghost', href: '#/auth' }, T('signin'))),
          h('p', { class: 'muted note' }, T('l_free', { n: c.signupCredits })),
          h('div', { class: 'lang-pick' }, langSel)),
        demo),
      section(T('l_how'), h('div', { class: 'cards' },
        card(T('l_s1t'), T('l_s1'), 1), card(T('l_s2t'), T('l_s2', { n: langs }), 2), card(T('l_s3t'), T('l_s3'), 3))),
      section(T('l_feat'), h('div', { class: 'cards two' },
        card(T('l_f1t'), T('l_f1')), card(T('l_f2t'), T('l_f2')), card(T('l_f3t'), T('l_f3', { n: langs })), card(T('l_f4t'), T('l_f4')))),
      section(T('l_trust'), h('ul', { class: 'ticks' }, ['l_t1', 'l_t2', 'l_t3', 'l_t4'].map((k) => h('li', {}, T(k))))),
      section(T('l_price'), h('div', { class: 'card' },
        h('p', {}, T('l_price_body', { n: c.signupCredits })),
        h('p', { class: 'prices' }, Object.entries(c.costs).map(([m, n]) => h('span', { class: 'chip price' }, T('mode_' + m) + ': ' + n))))),
      section(T('l_faq'), [['l_q1', 'l_a1'], ['l_q2', 'l_a2'], ['l_q3', 'l_a3']].map(([q, a]) =>
        h('details', { class: 'card faq' }, h('summary', {}, T(q)), h('p', { class: 'muted' }, T(a))))),
      h('section', { class: 'lsec final' }, h('h2', {}, T('l_final')), cta('big'), h('p', { class: 'muted note' }, T('l_free', { n: c.signupCredits }))),
    ];
  }

  // Opened from the sign-up email: the password chosen at sign-up confirms it is the same person.
  function verifyView(token) {
    const pw = pwInput('current-password');
    return [h('h1', {}, T('verify_title')), h('div', { class: 'card' }, h('p', { class: 'muted' }, T('verify_help')),
      form([field(T('password'), pw)], T('verify_btn'), async () => {
        const r = await api('POST', '/verify', { token, password: pw.value });
        signedIn(r.user, T('verified_toast'));
      }))];
  }

  function forgotView() {
    const email = h('input', { type: 'email', autocomplete: 'email', required: true, maxlength: 120 });
    const card = h('div', { class: 'card' }, h('p', { class: 'muted' }, T('forgot_help')),
      form([field(T('email'), email)], T('forgot_btn'), async () => {
        await api('POST', '/password/forgot', { email: email.value });
        card.replaceChildren(h('p', {}, T('forgot_sent')), h('p', { class: 'muted note' }, T('check_spam')), h('a', { href: '#/auth' }, T('back_signin')));
      }), h('p', { class: 'note' }, h('a', { href: '#/auth' }, T('back_signin'))));
    return [h('h1', {}, T('forgot_title')), card];
  }

  // Opened from the password reset email.
  function resetView(token) {
    const pw = pwInput('new-password');
    return [h('h1', {}, T('reset_title')), h('div', { class: 'card' }, h('p', { class: 'muted' }, T('reset_help')),
      form([field(T('new_password'), pw)], T('reset_btn'), async () => {
        const r = await api('POST', '/password/reset', { token, password: pw.value });
        signedIn(r.user, T('reset_done'));
      }))];
  }

  function writeView() {
    const modes = ['openers', 'replies', 'profile'];
    const tabs = h('div', { class: 'tabs', role: 'tablist' });
    const out = h('div', { 'aria-live': 'polite' });
    const tone = select(toneOptions(), S.user.tone), lang = select(S.cfg.languages, S.user.language);
    const text = h('textarea', { id: 'context', maxlength: 4000 });
    const label = h('label', { for: 'context' });
    const file = h('input', { type: 'file', accept: 'image/*' });
    const preview = h('img', { alt: '', class: 'preview', hidden: true });
    const voiceBox = h('input', { type: 'checkbox', checked: true });
    let image = null;
    file.addEventListener('change', async () => {
      if (!file.files[0]) { image = null; preview.hidden = true; return; }
      try { image = await readImage(file.files[0]); preview.src = image; preview.hidden = false; } catch (e) { toast(e.message); file.value = ''; image = null; preview.hidden = true; }
    });
    const run = button('', async () => {
      out.replaceChildren(h('p', { class: 'muted' }, T('thinking')));
      try {
        const r = await api('POST', '/generate', { mode: S.mode, tone: tone.value, language: lang.value, context: text.value, image, useVoice: voiceBox.checked });
        setCredits(r.credits);
        out.replaceChildren(...r.suggestions.map((s) => h('div', { class: 'copy' }, h('div', {}, s.text),
          s.meaning ? h('div', { class: 'muted meaning' }, T('meaning') + ': ' + s.meaning) : null,
          s.why ? h('div', { class: 'muted why' }, s.why) : null,
          h('div', { class: 'row actions' }, button(T('copy'), () => copyText(s.text), 'ghost'), button(T('save'), async () => { await api('POST', '/favorites', { text: s.text }); toast(T('saved_toast')); }, 'ghost')))),
          r.tip ? h('p', { class: 'muted' }, T('tip') + ': ' + r.tip) : null);
      } catch (e) { out.replaceChildren(h('p', { class: 'err' }, e.message)); }
    });
    const drawTabs = () => {
      tabs.replaceChildren(...modes.map((k) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.mode === k), onclick: () => { S.mode = k; drawTabs(); } }, T('mode_' + k))));
      label.textContent = T('lbl_' + S.mode); text.placeholder = T('ph_' + S.mode);
      run.textContent = T('go', { n: S.cfg.costs[S.mode] });
    };
    drawTabs();
    return [h('h1', {}, T('write_title')), tabs,
      h('div', { class: 'card' }, h('div', { class: 'row' }, field(T('tone'), tone), field(T('language'), lang)), h('div', {}, label, text),
        field(T('screenshot'), file), preview,
        S.user.voice ? h('label', { class: 'check text' }, voiceBox, T('use_voice')) : null,
        h('p', { class: 'muted note' }, T('privacy_note')), run),
      out];
  }

  async function savedView() {
    const favs = await api('GET', '/favorites');
    return [h('h1', {}, T('saved_title')), favs.length ? favs.map((f) => h('div', { class: 'copy' }, h('div', {}, f.text),
      h('div', { class: 'row actions' }, button(T('copy'), () => copyText(f.text), 'ghost'),
        button(T('delete'), async () => { await api('DELETE', '/favorites/' + encodeURIComponent(f.id)); route(); }, 'ghost')))) : h('p', { class: 'muted' }, T('saved_empty'))];
  }

  async function creditsView() {
    const led = await api('GET', '/ledger');
    return [h('h1', {}, T('credits_title')),
      h('div', { class: 'card' }, h('p', {}, h('span', { class: 'stat' }, S.user.credits), ' ' + T('credits_left')),
        S.cfg.billing
          ? h('div', { class: 'row' }, S.cfg.packs.map((p) => h('div', {}, h('strong', {}, p.credits), h('div', { class: 'muted' }, money(p.price)),
            button(T('buy'), async () => { const r = await api('POST', '/billing/checkout', { packId: p.id }); setCredits(r.credits); toast(T('added_test')); route(); }))))
          : h('p', { class: 'muted' }, T('e_billing_off'))),
      h('div', { class: 'card' }, h('h2', {}, T('history')), h('table', {}, ...led.map((l) => h('tr', {}, h('td', {}, new Date(l.at).toLocaleDateString(S.lang)), h('td', {}, reasonLabel(l.reason)), h('td', {}, (l.delta > 0 ? '+' : '') + l.delta)))))];
  }

  function settingsView() {
    const tone = select(toneOptions(), S.user.tone), lang = select(S.cfg.languages, S.user.language), ui = uiLangSelect(S.user.uiLang || S.lang);
    const voice = h('textarea', { maxlength: 1500, placeholder: T('voice_ph'), 'aria-label': T('voice_title') });
    voice.value = S.user.voice || '';
    const delPw = h('input', { type: 'password', autocomplete: 'current-password', maxlength: 200 });
    const curPw = pwInput('current-password'), newPw = pwInput('new-password');
    return [h('h1', {}, T('settings_title')),
      h('div', { class: 'card' }, field(T('ui_lang'), ui), field(T('default_tone'), tone), field(T('default_lang'), lang),
        h('h2', { class: 'mt16' }, T('voice_title')), h('p', { class: 'muted note' }, T('voice_help')), voice,
        button(T('save_btn'), async () => {
          S.user = await api('PATCH', '/me', { tone: tone.value, language: lang.value, uiLang: ui.value, voice: voice.value });
          setLang(S.user.uiLang); toast(T('saved_toast')); route();
        }),
        ' ', button(T('signout'), async () => signOut(), 'ghost')),
      h('div', { class: 'card' }, h('h2', {}, T('pw_title')),
        form([field(T('pw_current'), curPw), field(T('new_password'), newPw)], T('pw_btn'), async () => {
          await api('POST', '/me/password', { current: curPw.value, password: newPw.value });
          curPw.value = ''; newPw.value = ''; toast(T('pw_changed'));
        })),
      h('div', { class: 'card' }, h('h2', {}, T('export_title')), h('p', { class: 'muted' }, T('export_help')),
        button(T('export_btn'), async () => {
          const data = await api('GET', '/me/export');
          const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
          const a = h('a', { href: url, download: 'flirtuoso-my-data.json', hidden: true });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        }, 'ghost')),
      h('div', { class: 'card' }, h('h2', {}, T('del_title')), h('p', { class: 'muted' }, T('del_help')), field(T('del_pw'), delPw),
        button(T('del_btn'), async () => {
          if (!delPw.value) { delPw.focus(); throw new Error(T('del_pw')); }
          if (confirm(T('del_confirm'))) { await api('DELETE', '/me', { password: delPw.value }); signOut(false); }
        }, 'ghost danger'))];
  }

  // ---------- router ----------
  let renderSeq = 0;
  async function route() {
    const seq = ++renderSeq; // a slower, older render must not overwrite a newer one
    const hash = location.hash || '#/';
    try {
      if (!S.cfg) S.cfg = await api('GET', '/config');
      if (!S.checked) {
        await adoptOldToken();
        S.user = await whoami();
        S.checked = true;
        if (S.user) setLang(S.user.uiLang);
      }
    } catch (e) {
      if (seq === renderSeq) $app.replaceChildren(h('p', { class: 'err' }, e.message), button(T('e_retry'), route));
      return;
    }
    if (seq !== renderSeq) return;
    setLang(S.lang);
    document.getElementById('nav').hidden = !S.user;
    document.getElementById('guest').hidden = Boolean(S.user);
    document.body.classList.toggle('landing', !S.user && hash === '#/');
    const b = document.getElementById('banner');
    const modes = Object.entries({ m_ai: S.cfg.mock.ai, m_pay: S.cfg.mock.billing, m_mail: S.cfg.mock.mail }).filter(([, v]) => v).map(([k]) => T(k));
    b.hidden = !modes.length; b.textContent = modes.length ? T('banner', { x: modes.join(', ') }) : '';
    if (S.user) document.getElementById('credits').textContent = S.user.credits;
    // Email links work whether or not someone is signed in on this device.
    const link = /^#\/(verify|reset)\/([a-f0-9]{64})$/.exec(hash);
    let view;
    try {
      if (link) view = link[1] === 'verify' ? verifyView(link[2]) : resetView(link[2]);
      else if (hash === '#/forgot') view = forgotView();
      else if (!S.user && hash === '#/') view = landingView();
      else if (!S.user) view = authView(hash === '#/signup' ? 'register' : 'login');
      else if (hash === '#/saved') view = await savedView();
      else if (hash === '#/credits') view = await creditsView();
      else if (hash === '#/settings') view = settingsView();
      else if (hash === '#/auth' || hash === '#/signup') { go('#/', true); return; }
      else view = writeView();
    } catch (e) { view = [h('p', { class: 'err' }, e.message)]; }
    if (seq !== renderSeq) return;
    $app.replaceChildren(...view.flat()); // views may return nested arrays (savedView does)
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
