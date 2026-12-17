(() => {
  const $app = document.getElementById('app');
  const S = { token: null, user: null, cfg: null, tab: 'copy' };
  try { S.token = localStorage.getItem('af_token'); } catch (e) { /* storage blocked */ }

  // ---------- language ----------
  // App language: the user's saved choice, else this browser's last choice, else the browser language, else English.
  const I = window.I18N;
  let lang = 'en';
  function pickLang(...candidates) {
    for (const c of candidates) { const l = String(c || '').toLowerCase().slice(0, 2); if (I.dict[l]) return l; }
    return 'en';
  }
  function setLang(l) {
    lang = pickLang(l);
    document.documentElement.lang = lang;
    try { localStorage.setItem('af_lang', lang); } catch (e) { /* ignore */ }
  }
  let saved = null;
  try { saved = localStorage.getItem('af_lang'); } catch (e) { /* ignore */ }
  setLang(pickLang(saved, ...(navigator.languages || [navigator.language])));

  const has = (key) => key in I.dict.en;
  const num = (v) => new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(v);
  // t('key', { n: 3, name: 'x' }): {name} placeholders; plural objects pick their form from vars.n.
  function t(key, vars = {}) {
    let s = (I.dict[lang] && I.dict[lang][key]) ?? I.dict.en[key];
    if (s == null) return key;
    if (typeof s === 'object') s = s[new Intl.PluralRules(lang).select(vars.n)] ?? s.other;
    return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (typeof vars[k] === 'number' ? num(vars[k]) : String(vars[k])) : m));
  }
  const credits = (n) => t('credits.n', { n });
  function marketName(code) {
    if (has('market.' + code)) return t('market.' + code);
    try { return new Intl.DisplayNames([lang], { type: 'region' }).of(code); } catch (e) { return S.cfg.markets[code].name; }
  }
  function languageName(code) {
    try { return new Intl.DisplayNames([lang], { type: 'language' }).of(code); } catch (e) { return code; }
  }
  function langSelect(value) {
    return h('select', {}, ...S.cfg.uiLanguages.filter((l) => I.dict[l]).map((l) => h('option', { value: l, selected: l === value }, I.names[l])));
  }

  // ---------- helpers ----------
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
    const el = document.getElementById('toast');
    el.textContent = msg; el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2800);
  }
  async function api(method, path, body) {
    const r = await fetch('/api' + path, {
      method, headers: { 'content-type': 'application/json', ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && S.token) { signOut(); throw new Error(t('err.session_expired')); }
    if (!r.ok) throw new Error(j.code && has('err.' + j.code) ? t('err.' + j.code, j.vars || {}) : j.error || t('err.request_failed'));
    return j;
  }
  // Run an action on a button: disable it, show errors as toast.
  function act(btn, fn) {
    return async () => {
      btn.disabled = true;
      try { await fn(); } catch (e) { toast(e.message); } finally { btn.disabled = false; }
    };
  }
  function button(label, fn, cls) {
    const b = h('button', { class: cls || '' }, label);
    b.addEventListener('click', act(b, fn));
    return b;
  }
  const field = (label, input, hint) => h('div', {}, h('label', {}, label), input, hint ? h('p', { class: 'hint' }, hint) : null);
  const money = (v, cur) => new Intl.NumberFormat(lang, { style: 'currency', currency: cur }).format(v);
  // Tap-to-explain: term(label, glossKey) is a button; tapping it shows that word's explanation in `box`.
  function explainer() {
    const box = h('p', { class: 'explain', hidden: true, 'aria-live': 'polite' });
    let open = null;
    const term = (label, key) => {
      const b = h('button', { type: 'button', class: 'term', 'aria-expanded': 'false' }, label);
      b.addEventListener('click', () => {
        open = open === key ? null : key;
        box.hidden = !open;
        box.textContent = open ? t(key) : '';
        (b.closest('.card') || document).querySelectorAll('.term').forEach((x) => x.setAttribute('aria-expanded', 'false'));
        b.setAttribute('aria-expanded', String(!!open));
      });
      return b;
    };
    return { box, term, hint: () => h('p', { class: 'hint' }, t('gloss.hint')) };
  }
  function setCredits(n) { S.user.credits = n; document.getElementById('credits').textContent = n; }
  const cost = (k) => S.cfg.creditCosts[k];
  const withCost = (label, k) => `${label} (${credits(cost(k))})`;
  const userCurrency = () => S.user.currency || S.cfg.markets[S.user.market].currency;
  // Same rule as the server: the client's currency if the pack lists it, otherwise the billing currency.
  function priceFor(pack) {
    const cur = pack.prices[userCurrency()] != null ? userCurrency() : S.cfg.billingCurrency;
    return new Intl.NumberFormat(lang, { style: 'currency', currency: cur }).format(pack.prices[cur]);
  }
  function ledgerLabel(reason) {
    const map = { 'signup bonus': 'ledger.signup', copy: 'copy.title', images: 'tab.images', video: 'tab.video', 'sales page': 'tab.page' };
    if (map[reason]) return t(map[reason]);
    if (reason.startsWith('refund: ')) return t('ledger.refund', { what: ledgerLabel(reason.slice(8)) });
    if (reason.startsWith('mock purchase') || reason.startsWith('stripe')) return t('ledger.purchase');
    return reason;
  }
  function signOut() {
    S.token = null; S.user = null;
    try { localStorage.removeItem('af_token'); } catch (e) { /* ignore */ }
    location.hash = '#/auth'; route();
  }
  function signedIn(r) {
    S.token = r.token; S.user = r.user;
    if (S.user.uiLang) setLang(S.user.uiLang);
    try { localStorage.setItem('af_token', r.token); } catch (e) { /* ignore */ }
  }

  // ---------- views ----------
  function authView() {
    let mode = 'login';
    const wrap = h('div', { class: 'card' });
    const pick = langSelect(lang);
    pick.addEventListener('change', () => { setLang(pick.value); route(); });
    const draw = () => {
      const email = h('input', { type: 'email', autocomplete: 'email', required: true });
      const pw = h('input', { type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: 8, required: true });
      const err = h('p', { class: 'err' });
      const form = h('form', {}, field(t('auth.email'), email), field(t('auth.password'), pw), err);
      const go = h('button', { type: 'submit' }, mode === 'login' ? t('auth.signin') : t('auth.register'));
      form.append(go);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault(); go.disabled = true; err.textContent = '';
        try {
          const r = await api('POST', mode === 'login' ? '/login' : '/register', { email: email.value, password: pw.value, uiLang: lang });
          signedIn(r);
          location.hash = mode === 'login' ? '#/' : '#/settings'; route();
        } catch (e) { err.textContent = e.message; go.disabled = false; }
      });
      wrap.replaceChildren(
        h('h2', {}, mode === 'login' ? t('auth.signin') : t('auth.registerTitle')), form,
        h('button', { class: 'ghost', type: 'button', onclick: () => { mode = mode === 'login' ? 'register' : 'login'; draw(); } }, mode === 'login' ? t('auth.toRegister') : t('auth.toSignin'))
      );
    };
    draw();
    return [h('h1', {}, t('auth.title')), wrap, h('div', { class: 'card' }, field(t('lang.label'), pick)), legalLinks()];
  }

  async function listView() {
    const camps = await api('GET', '/campaigns');
    const results = camps.some((c) => c.launch) ? await api('GET', '/results') : [];
    const url = h('input', { type: 'url', placeholder: 'https://your-shop.com/product' });
    const name = h('input', { placeholder: t('list.namePh'), maxlength: 80 });
    const desc = h('textarea', { placeholder: t('list.descPh'), maxlength: 1500 });
    const aud = h('input', { placeholder: t('list.audiencePh'), maxlength: 200 });
    // Tone values stay English: they go into the AI brief. Only the labels are translated.
    const tone = h('select', {}, ...['friendly', 'professional', 'playful', 'urgent', 'luxury'].map((v) => h('option', { value: v }, t('tone.' + v))));
    const go = button(t('list.create'), async () => {
      const c = await api('POST', '/campaigns', { url: url.value, name: name.value, description: desc.value, audience: aud.value, tone: tone.value });
      location.hash = '#/c/' + c.id;
    });
    return [
      h('h1', {}, t('list.new')),
      h('div', { class: 'card' }, field(t('list.link'), url, t('tip.link')), h('p', { class: 'muted' }, t('list.or')), field(t('list.name'), name), field(t('list.desc'), desc, t('tip.desc')),
        h('div', { class: 'row' }, field(t('list.audience'), aud, t('tip.audience')), field(t('list.tone'), tone)), go),
      h('h1', {}, t('list.yours')),
      h('div', { class: 'list' }, camps.length ? camps.map((c) => h('a', { class: 'item', href: '#/c/' + c.id }, h('span', {}, c.name), h('span', { class: 'chip ' + (c.launch ? '' : 'warn') }, c.launch ? t('list.launched') : t('list.draft')))) : h('p', { class: 'muted' }, t('list.empty'))),
      results.length ? resultsCard(results) : null,
    ];
  }

  // The client's own campaigns side by side, newest first. The best click rate (with enough data) gets a chip.
  function resultsCard(rows) {
    const ex = explainer();
    const ready = rows.filter((r) => r.impressions >= S.cfg.optimizer.minImpressions);
    const best = ready.length >= 2 ? ready.reduce((a, b) => (b.ctr > a.ctr ? b : a)) : null;
    const th = (label, key) => h('th', {}, key ? ex.term(label, key) : label);
    return h('div', { class: 'card' }, h('h2', {}, t('results.title')), h('p', { class: 'hint' }, t('results.hint')),
      h('div', { class: 'scroll' }, h('table', {},
        h('tr', {}, th(t('results.campaign')), th(t('stats.ctr'), 'gloss.ctr'), th(t('stats.clicks'), 'gloss.clicks'), th(t('stats.spendCol'), 'gloss.spend'), th(t('stats.cpcCol'), 'gloss.cpc')),
        ...rows.map((r) => h('tr', {},
          h('td', { class: 'name' }, h('a', { href: '#/c/' + r.id }, r.name), best && best.id === r.id ? [' ', h('span', { class: 'chip' }, t('opt.best'))] : null,
            h('div', { class: 'hint' }, `${t('results.started')}: ${new Date(r.launchedAt).toLocaleDateString(lang)}`)),
          h('td', { class: 'n' }, num(r.ctr)), h('td', { class: 'n' }, num(r.clicks)),
          h('td', { class: 'n' }, money(r.spend, r.currency)), h('td', { class: 'n' }, r.cpc == null ? '–' : money(r.cpc, r.currency)))))),
      ex.box, ex.hint());
  }

  // Step guide shown above a campaign's tabs: done steps get a check, the current one is highlighted.
  // The sales page is optional when the campaign already has a product link.
  function guide(c, go) {
    const steps = [['copy', c.copy.length > 0], ['images', c.images.length > 0], ['page', !!c.page, !!c.url && !c.page], ['launch', !!c.launch], ['stats', false]];
    const cur = c.launch ? 'stats' : (steps.find(([, done, optional]) => !done && !optional) || ['launch'])[0];
    return [
      h('ol', { class: 'steps', 'aria-label': t('guide.title') }, ...steps.map(([k, done, optional], i) =>
        h('li', { class: k === cur ? 'now' : done ? 'done' : '', 'aria-current': k === cur ? 'step' : null }, `${done ? '✓' : i + 1} ${t('tab.' + k)}`, optional ? ` (${t('guide.optional')})` : ''))),
      h('p', { class: 'hint' }, h('strong', {}, t('guide.next', { step: t('tab.' + cur) })), ' ', t('guide.hint.' + cur)),
      S.tab !== cur ? h('button', { class: 'ghost small', type: 'button', onclick: () => go(cur) }, t('guide.go')) : null,
    ];
  }

  async function campaignView(id) {
    let c = await api('GET', '/campaigns/' + id);
    const body = h('div');
    const tabsEl = h('div', { class: 'tabs', role: 'tablist' });
    const tabs = ['copy', 'images', 'video', 'page', 'launch', 'stats'];
    const guideEl = h('div', { class: 'guide' });
    const draw = async () => {
      guideEl.replaceChildren(...guide(c, (k) => { S.tab = k; draw(); }).filter(Boolean));
      tabsEl.replaceChildren(...tabs.map((k) => h('button', { role: 'tab', 'aria-selected': String(S.tab === k), onclick: () => { S.tab = k; draw(); } }, t('tab.' + k))));
      body.replaceChildren(h('p', { class: 'muted' }, t('loading')));
      try { body.replaceChildren(...[].concat(await tabBody(c, S.tab, async () => { c = await api('GET', '/campaigns/' + id); draw(); }))); } catch (e) { body.replaceChildren(h('p', { class: 'err' }, e.message)); }
    };
    await draw();
    return [h('h1', {}, c.name), h('p', { class: 'muted' }, c.description.slice(0, 160)), guideEl, tabsEl, body];
  }

  async function tabBody(c, tab, refresh) {
    const box = h('div', { class: 'card' });
    if (tab === 'copy') {
      box.append(h('h2', {}, t('copy.title')));
      c.copy.forEach((v) => box.append(h('div', { class: 'copy' }, h('strong', {}, v.headline), h('div', {}, v.text), h('span', { class: 'chip' }, v.cta))));
      box.append(button(withCost(c.copy.length ? t('btn.regenerate') : t('btn.generate'), 'copy'), async () => { const r = await api('POST', `/campaigns/${c.id}/copy`); setCredits(r.credits); refresh(); }));
    }
    if (tab === 'images') {
      box.append(h('h2', {}, t('images.title')));
      if (!c.copy.length) box.append(h('p', { class: 'muted' }, t('images.needCopy')));
      else {
        const sel = h('select', {}, ...c.copy.map((v, i) => h('option', { value: i }, v.headline)));
        box.append(field(t('images.headline'), sel));
        if (c.images.length) box.append(h('div', { class: 'grid' }, c.images.map((i) => h('figure', { style: 'margin:0' }, h('img', { src: i.url, alt: t('images.alt', { size: t('size.' + i.size) }), loading: 'lazy' }), h('figcaption', { class: 'muted' }, `${t('size.' + i.size)} ${i.w}x${i.h} `, i.url.startsWith('data:') || i.url.startsWith('https://') ? h('a', { href: i.url, download: `${c.name.replace(/\W+/g, '-')}-${i.size}.${i.url.startsWith('data:image/svg') ? 'svg' : 'png'}`, target: '_blank', rel: 'noopener' }, t('download')) : null)))));
        box.append(button(withCost(t('images.generate'), 'images'), async () => { const r = await api('POST', `/campaigns/${c.id}/images`, { copyIndex: +sel.value }); setCredits(r.credits); refresh(); }));
      }
    }
    if (tab === 'video') {
      box.append(h('h2', {}, t('video.title')));
      const status = h('p', { class: 'muted' });
      if (c.video) {
        box.append(h('p', {}, c.video.script), status);
        const j = await api('GET', '/jobs/' + c.video.jobId);
        status.textContent = t('video.status', { status: t('job.' + j.status) }) + (j.resultUrl ? ' (' + j.resultUrl + ')' : '');
        if (j.status === 'queued' || j.status === 'running') setTimeout(() => { if (document.body.contains(status)) refresh(); }, 1500);
        if (j.status === 'done' && j.resultUrl && j.resultUrl.startsWith('https://')) box.append(h('video', { src: j.resultUrl, controls: true, style: 'width:100%;max-width:360px' }));
      }
      box.append(button(withCost(c.video ? t('video.another') : t('video.create'), 'video'), async () => { const r = await api('POST', `/campaigns/${c.id}/video`); setCredits(r.credits); refresh(); }));
    }
    if (tab === 'page') {
      box.append(h('h2', {}, t('tab.page')));
      if (c.page) {
        const ct = c.page.content;
        const hero = h('input', { value: ct.hero }), sub = h('input', { value: ct.sub }), cta = h('input', { value: ct.cta });
        const order = h('input', { type: 'url', value: c.page.orderUrl, placeholder: 'https://' });
        const color = h('input', { type: 'color', value: c.page.color });
        box.append(h('iframe', { src: '/p/' + c.id, title: t('page.preview'), sandbox: '' }), field(t('page.headline'), hero), field(t('page.sub'), sub), field(t('page.button'), cta), field(t('page.order'), order), field(t('page.color'), color),
          button(t('page.save'), async () => { await api('PATCH', `/campaigns/${c.id}/page`, { hero: hero.value, sub: sub.value, cta: cta.value, orderUrl: order.value, color: color.value }); toast(t('saved')); refresh(); }),
          h('p', {}, h('a', { href: '/p/' + c.id, target: '_blank', rel: 'noopener' }, t('page.open'))));
      }
      box.append(button(withCost(c.page ? t('page.regenerate') : t('page.generate'), 'salesPage'), async () => { const r = await api('POST', `/campaigns/${c.id}/page`); setCredits(r.credits); refresh(); }, c.page ? 'ghost' : ''));
    }
    if (tab === 'launch') {
      box.append(h('h2', {}, t('launch.title')));
      if (c.launch) {
        const l = c.launch;
        box.append(h('p', {}, t('launch.done', { budget: l.dailyBudget, currency: l.currency, days: t('days.n', { n: l.days }), countries: l.countries.join(', ') })),
          h('span', { class: 'chip warn' }, l.mock ? t('launch.mockChip') : t('launch.realChip')));
      } else if (!c.copy.length || !c.images.length) {
        box.append(h('p', { class: 'muted' }, t('launch.needAssets')));
      } else {
        const marks = c.copy.map((v, i) => h('input', { type: 'checkbox', checked: i === 0, value: i }));
        const daily = h('input', { type: 'number', min: 1, max: 500, value: 5, step: 1 }), days = h('input', { type: 'number', min: 1, max: 30, value: 7 });
        const countries = h('input', { value: S.cfg.markets[S.user.market].metaCountry, maxlength: 60 });
        const cur = userCurrency();
        const total = h('p', { class: 'hint' });
        const updateTotal = () => {
          const d = +daily.value, n = Math.floor(+days.value);
          total.textContent = d > 0 && n > 0 ? t('tip.total', { total: d * n, currency: cur, days: t('days.n', { n }) }) : '';
        };
        daily.addEventListener('input', updateTotal); days.addEventListener('input', updateTotal); updateTotal();
        box.append(h('p', { class: 'muted' }, t('launch.pickHint')),
          ...c.copy.map((v, i) => h('div', { class: 'copy' }, h('label', {}, marks[i], h('span', {}, h('strong', {}, v.headline), h('br'), v.text)))),
          h('div', { class: 'row' }, field(t('launch.daily', { currency: cur }), daily, t('tip.daily', { low: 5, high: 10, currency: cur })), field(t('launch.days'), days, t('tip.days'))),
          total, field(t('launch.countries'), countries, t('tip.countries')),
          button(t('launch.go'), async () => {
            const r = await api('POST', `/campaigns/${c.id}/launch`, { dailyBudget: +daily.value, days: +days.value, copyIndexes: marks.filter((m) => m.checked).map((m) => +m.value), countries: countries.value.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) });
            toast(r.launch.mock ? t('launch.mockToast') : t('launch.realToast')); refresh();
          }, 'green'));
      }
    }
    if (tab === 'stats') {
      box.append(h('h2', {}, t('stats.title')));
      if (!c.launch) box.append(h('p', { class: 'muted' }, t('stats.notLaunched')));
      else {
        const r = await api('GET', `/campaigns/${c.id}/report`);
        const a = r.totals, cur = c.launch.currency;
        const ex = explainer();
        const stat = (label, key, v) => h('div', {}, h('div', { class: 'stat' }, v), ex.term(label, key));
        const maybe = (v) => (v == null ? '–' : num(v));
        box.append(h('div', { class: 'row' },
          stat(t('stats.impressions'), 'gloss.impressions', num(a.impressions)), stat(t('stats.clicks'), 'gloss.clicks', num(a.clicks)),
          stat(t('stats.ctr'), 'gloss.ctr', num(a.ctr)), stat(t('stats.spend', { currency: cur }), 'gloss.spend', num(a.spend)),
          stat(t('stats.cpc', { currency: cur }), 'gloss.cpc', maybe(a.cpc)), stat(t('stats.orders'), 'gloss.orders', maybe(a.orders))), ex.box, ex.hint());
        if (a.mock) box.append(h('p', { class: 'muted' }, t('stats.mock')));
        box.append(button(t('refresh'), async () => refresh(), 'ghost'));
        return [adviceCard(r), box, optimizerCard(c, r, refresh)];
      }
    }
    return box;
  }

  // "What to do now": advice from the campaign's own numbers (its ads compared, and the client's earlier campaigns).
  function adviceCard(r) {
    return h('div', { class: 'card advice' }, h('h2', {}, t('advice.title')),
      h('ul', {}, ...r.advice.map((x) => h('li', { class: x.kind }, has('advice.' + x.code) ? t('advice.' + x.code, x.vars || {}) : x.code))));
  }

  function optimizerCard(c, o, refresh) {
    const box = h('div', { class: 'card' }, h('h2', {}, t('opt.title')));
    const ex = explainer();
    if (o.ads.length) {
      const statusChip = (a) => h('span', { class: 'chip ' + (a.status === 'ACTIVE' ? '' : 'warn') }, a.status === 'ACTIVE' ? t('opt.running') : t('opt.paused'));
      const th = (key, gloss) => h('th', {}, gloss ? ex.term(t(key), gloss) : t(key));
      box.append(h('div', { class: 'scroll' }, h('table', {},
        h('tr', {}, th('opt.ad'), th('stats.ctr', 'gloss.ctr'), th('stats.impressions', 'gloss.impressions'), th('stats.clicks', 'gloss.clicks'), th('stats.spendCol', 'gloss.spend')),
        ...o.ads.map((a) => h('tr', {},
          h('td', { class: 'name' }, a.headline, h('div', { class: 'chips' }, statusChip(a), a.best ? h('span', { class: 'chip' }, t('opt.best')) : null)),
          h('td', { class: 'n' }, num(a.ctr)), h('td', { class: 'n' }, num(a.impressions)), h('td', { class: 'n' }, num(a.clicks)), h('td', { class: 'n' }, num(a.spend)))))),
        ex.box);
    }
    const rec = o.recommendation;
    const reason = rec.code && has('opt.' + rec.code) ? t('opt.' + rec.code, rec.vars || {}) : rec.reason;
    box.append(h('p', {}, h('strong', {}, rec.action === 'pause' ? t('opt.suggestion') : t('opt.statusLabel')), reason));
    if (rec.action === 'pause') {
      box.append(button(t('opt.pauseBtn'), async () => {
        const r = await api('POST', `/campaigns/${c.id}/optimize`);
        toast(r.applied ? t('opt.pausedToast') : t('opt.nothing')); refresh();
      }));
    }
    if (o.ads.length) {
      const auto = h('input', { type: 'checkbox', checked: o.autoOptimize });
      auto.addEventListener('change', async () => {
        auto.disabled = true;
        try { await api('PATCH', `/campaigns/${c.id}/optimizer`, { auto: auto.checked }); toast(auto.checked ? t('opt.autoOn') : t('opt.autoOff')); }
        catch (e) { auto.checked = !auto.checked; toast(e.message); } finally { auto.disabled = false; }
      });
      const every = o.everyMinutes >= 60 ? t('every.h', { n: Math.round(o.everyMinutes / 60) }) : t('every.min', { n: o.everyMinutes });
      box.append(h('div', { class: 'copy', style: 'margin-top:12px' }, h('label', {}, auto,
        h('span', {}, h('strong', {}, t('opt.auto')), h('br'), t('opt.autoHelp', { every })))));
    }
    if (o.log.length) {
      box.append(h('h2', { style: 'margin-top:16px' }, t('opt.log')), h('ul', {}, ...o.log.map((l) => h('li', {}, t(l.by === 'auto' ? 'opt.logAuto' : 'opt.logYou', { when: new Date(l.at).toLocaleString(lang), headline: l.headline })))));
    }
    return box;
  }

  async function billingView() {
    const led = await api('GET', '/ledger');
    return [
      h('h1', {}, t('nav.credits')),
      h('div', { class: 'card' }, h('p', {}, h('span', { class: 'stat' }, num(S.user.credits)), ' ', t('billing.left', { n: S.user.credits })),
        h('div', { class: 'row' }, S.cfg.packs.map((p) => h('div', {}, h('strong', {}, credits(p.credits)), h('div', { class: 'muted' }, priceFor(p)),
          button(t('billing.buy'), async () => {
            const r = await api('POST', '/billing/checkout', { packId: p.id });
            if (r.url) location.href = r.url; else { setCredits(r.credits); toast(t('billing.mockToast')); route(); }
          }))))),
      h('div', { class: 'card' }, h('h2', {}, t('billing.history')), h('table', {}, ...led.map((l) => h('tr', {}, h('td', {}, new Date(l.at).toLocaleDateString(lang)), h('td', {}, ledgerLabel(l.reason)), h('td', {}, (l.delta > 0 ? '+' : '') + l.delta))))),
    ];
  }

  function settingsView() {
    const u = S.user;
    const ui = langSelect(lang);
    const biz = h('input', { value: u.business || '', maxlength: 80 });
    const mk = h('select', {}, ...Object.entries(S.cfg.markets).map(([k, m]) => h('option', { value: k, selected: k === u.market }, `${marketName(k)} (${languageName(m.langCode)})`)));
    const adLang = h('input', { value: u.language || '', placeholder: t('settings.adLangPh'), maxlength: 40 });
    const cur = h('input', { value: u.currency || '', placeholder: t('settings.currencyPh'), maxlength: 3 });
    const brand = h('input', { type: 'color', value: u.brandColor || '#6c7bff' });
    return [h('h1', {}, t('nav.settings')), h('div', { class: 'card' },
      field(t('settings.uiLang'), ui), field(t('settings.business'), biz), field(t('settings.brand'), brand), field(t('settings.market'), mk), field(t('settings.adLang'), adLang), field(t('settings.currency'), cur),
      button(t('settings.save'), async () => {
        S.user = await api('PATCH', '/me', { uiLang: ui.value, business: biz.value, market: mk.value, language: adLang.value, currency: cur.value.toUpperCase(), brandColor: brand.value });
        const changed = S.user.uiLang !== lang;
        setLang(S.user.uiLang);
        toast(t('saved'));
        if (changed) route();
      }),
      button(t('settings.signout'), async () => signOut(), 'ghost')), deleteCard(), legalLinks()];
  }

  const legalLinks = () => h('p', { class: 'hint legal' },
    h('a', { href: '/privacy.html', target: '_blank', rel: 'noopener' }, t('legal.privacy')), ' · ',
    h('a', { href: '/terms.html', target: '_blank', rel: 'noopener' }, t('legal.terms')));

  // Delete account: hidden behind a first click, needs the password, says what is lost and what stays in Meta.
  function deleteCard() {
    const pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const form = h('div', { hidden: true }, h('p', { class: 'hint' }, t('delete.warn')), field(t('delete.password'), pw),
      button(t('delete.confirm'), async () => { await api('DELETE', '/me', { password: pw.value }); toast(t('delete.done')); signOut(); }, 'danger'));
    const open = h('button', { class: 'ghost', type: 'button', onclick: () => { form.hidden = false; open.hidden = true; } }, t('delete.open'));
    return h('div', { class: 'card' }, h('h2', {}, t('delete.title')), open, form);
  }

  // ---------- router ----------
  async function route() {
    const hash = location.hash || '#/';
    if (!S.cfg) S.cfg = await fetch('/api/config').then((r) => r.json());
    if (S.token && !S.user) {
      try { S.user = await api('GET', '/me'); } catch (e) { return; }
      if (S.user.uiLang) setLang(S.user.uiLang);
    }
    document.getElementById('nav').hidden = !S.token;
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
    const b = document.getElementById('banner');
    const modes = Object.entries({ 'banner.ai': S.cfg.mock.ai, 'banner.meta': S.cfg.mock.meta, 'banner.billing': S.cfg.mock.billing }).filter(([, v]) => v).map(([k]) => t(k));
    b.hidden = !modes.length; b.textContent = modes.length ? t('banner.test', { parts: modes.join(', ') }) : '';
    if (!S.token) { $app.replaceChildren(...authView()); return; }
    document.getElementById('credits').textContent = S.user.credits;
    let view;
    try {
      const m = hash.match(/^#\/c\/(\w+)/);
      if (m) view = await campaignView(m[1]);
      else if (hash === '#/billing') view = await billingView();
      else if (hash === '#/settings') view = settingsView();
      else if (hash === '#/auth') { location.hash = '#/'; return; }
      else view = await listView();
    } catch (e) { view = [h('p', { class: 'err' }, e.message)]; }
    $app.replaceChildren(...view.filter(Boolean)); // views may leave optional parts as null
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
