(() => {
  const $app = document.getElementById('app');
  const S = { token: null, user: null, cfg: null, tab: 'copy' };
  try { S.token = localStorage.getItem('af_token'); } catch (e) { /* storage blocked */ }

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
  const field = (label, input) => h('div', {}, h('label', {}, label), input);
  function setCredits(n) { S.user.credits = n; document.getElementById('credits').textContent = n; }
  const cost = (k) => S.cfg.creditCosts[k];
  const userCurrency = () => S.user.currency || S.cfg.markets[S.user.market].currency;
  // Same rule as the server: the client's currency if the pack lists it, otherwise the billing currency.
  function priceFor(pack) {
    const cur = pack.prices[userCurrency()] != null ? userCurrency() : S.cfg.billingCurrency;
    return pack.prices[cur] + ' ' + cur;
  }
  function signOut() {
    S.token = null; S.user = null;
    try { localStorage.removeItem('af_token'); } catch (e) { /* ignore */ }
    location.hash = '#/auth'; route();
  }

  // ---------- views ----------
  function authView() {
    let mode = 'login';
    const wrap = h('div', { class: 'card' });
    const draw = () => {
      const email = h('input', { type: 'email', autocomplete: 'email', required: true });
      const pw = h('input', { type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: 8, required: true });
      const err = h('p', { class: 'err' });
      const form = h('form', {}, field('Email', email), field('Password (min 8 characters)', pw), err);
      const go = h('button', { type: 'submit' }, mode === 'login' ? 'Sign in' : 'Create account');
      form.append(go);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault(); go.disabled = true; err.textContent = '';
        try {
          const r = await api('POST', mode === 'login' ? '/login' : '/register', { email: email.value, password: pw.value });
          S.token = r.token; S.user = r.user;
          try { localStorage.setItem('af_token', r.token); } catch (e) { /* ignore */ }
          location.hash = mode === 'login' ? '#/' : '#/settings'; route();
        } catch (e) { err.textContent = e.message; go.disabled = false; }
      });
      wrap.replaceChildren(
        h('h2', {}, mode === 'login' ? 'Sign in' : 'Create your account'), form,
        h('button', { class: 'ghost', type: 'button', onclick: () => { mode = mode === 'login' ? 'register' : 'login'; draw(); } }, mode === 'login' ? 'New here? Create account' : 'Have an account? Sign in')
      );
    };
    draw();
    return [h('h1', {}, 'Ads and sales pages from a product link'), wrap];
  }

  async function listView() {
    const camps = await api('GET', '/campaigns');
    const url = h('input', { type: 'url', placeholder: 'https://your-shop.com/product' });
    const name = h('input', { placeholder: 'Product name (optional if link is given)', maxlength: 80 });
    const desc = h('textarea', { placeholder: 'What is it, who is it for, why is it good?', maxlength: 1500 });
    const aud = h('input', { placeholder: 'Audience, e.g. truck drivers, new parents', maxlength: 200 });
    const tone = h('select', {}, ...['friendly', 'professional', 'playful', 'urgent', 'luxury'].map((t) => h('option', { value: t }, t)));
    const go = button('Create campaign', async () => {
      const c = await api('POST', '/campaigns', { url: url.value, name: name.value, description: desc.value, audience: aud.value, tone: tone.value });
      location.hash = '#/c/' + c.id;
    });
    return [
      h('h1', {}, 'New campaign'),
      h('div', { class: 'card' }, field('Product link', url), h('p', { class: 'muted' }, 'or describe it:'), field('Name', name), field('Description', desc),
        h('div', { class: 'row' }, field('Audience', aud), field('Tone', tone)), go),
      h('h1', {}, 'Your campaigns'),
      h('div', { class: 'list' }, camps.length ? camps.map((c) => h('a', { class: 'item', href: '#/c/' + c.id }, h('span', {}, c.name), h('span', { class: 'chip ' + (c.launch ? '' : 'warn') }, c.launch ? 'launched' : 'draft'))) : h('p', { class: 'muted' }, 'Nothing yet.')),
    ];
  }

  async function campaignView(id) {
    let c = await api('GET', '/campaigns/' + id);
    const body = h('div');
    const tabsEl = h('div', { class: 'tabs', role: 'tablist' });
    const tabs = [['copy', 'Copy'], ['images', 'Images'], ['video', 'Video'], ['page', 'Sales page'], ['launch', 'Launch'], ['stats', 'Analytics']];
    const draw = async () => {
      tabsEl.replaceChildren(...tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(S.tab === k), onclick: () => { S.tab = k; draw(); } }, l)));
      body.replaceChildren(h('p', { class: 'muted' }, 'Loading...'));
      try { body.replaceChildren(...[].concat(await tabBody(c, S.tab, async () => { c = await api('GET', '/campaigns/' + id); draw(); }))); } catch (e) { body.replaceChildren(h('p', { class: 'err' }, e.message)); }
    };
    await draw();
    return [h('h1', {}, c.name), h('p', { class: 'muted' }, c.description.slice(0, 160)), tabsEl, body];
  }

  async function tabBody(c, tab, refresh) {
    const box = h('div', { class: 'card' });
    if (tab === 'copy') {
      box.append(h('h2', {}, 'Ad copy'));
      c.copy.forEach((v) => box.append(h('div', { class: 'copy' }, h('strong', {}, v.headline), h('div', {}, v.text), h('span', { class: 'chip' }, v.cta))));
      box.append(button((c.copy.length ? 'Regenerate' : 'Generate') + ` (${cost('copy')} credit)`, async () => { const r = await api('POST', `/campaigns/${c.id}/copy`); setCredits(r.credits); refresh(); }));
    }
    if (tab === 'images') {
      box.append(h('h2', {}, 'Image ads: feed, story, post'));
      if (!c.copy.length) box.append(h('p', { class: 'muted' }, 'Generate ad copy first.'));
      else {
        const sel = h('select', {}, ...c.copy.map((v, i) => h('option', { value: i }, v.headline)));
        box.append(field('Headline to use', sel));
        if (c.images.length) box.append(h('div', { class: 'grid' }, c.images.map((i) => h('figure', { style: 'margin:0' }, h('img', { src: i.url, alt: `${i.size} ad image`, loading: 'lazy' }), h('figcaption', { class: 'muted' }, `${i.size} ${i.w}x${i.h} `, i.url.startsWith('data:') || i.url.startsWith('https://') ? h('a', { href: i.url, download: `${c.name.replace(/\W+/g, '-')}-${i.size}.${i.url.startsWith('data:image/svg') ? 'svg' : 'png'}`, target: '_blank', rel: 'noopener' }, 'Download') : null)))));
        box.append(button(`Generate images (${cost('images')} credits)`, async () => { const r = await api('POST', `/campaigns/${c.id}/images`, { copyIndex: +sel.value }); setCredits(r.credits); refresh(); }));
      }
    }
    if (tab === 'video') {
      box.append(h('h2', {}, 'AI video ad with avatar'));
      const status = h('p', { class: 'muted' });
      if (c.video) {
        box.append(h('p', {}, c.video.script), status);
        const j = await api('GET', '/jobs/' + c.video.jobId);
        status.textContent = 'Status: ' + j.status + (j.resultUrl ? ' (' + j.resultUrl + ')' : '');
        if (j.status === 'queued' || j.status === 'running') setTimeout(() => { if (document.body.contains(status)) refresh(); }, 1500);
        if (j.status === 'done' && j.resultUrl && j.resultUrl.startsWith('https://')) box.append(h('video', { src: j.resultUrl, controls: true, style: 'width:100%;max-width:360px' }));
      }
      box.append(button(`${c.video ? 'Make another' : 'Create video'} (${cost('video')} credits)`, async () => { const r = await api('POST', `/campaigns/${c.id}/video`); setCredits(r.credits); refresh(); }));
    }
    if (tab === 'page') {
      box.append(h('h2', {}, 'Sales page'));
      if (c.page) {
        const ct = c.page.content;
        const hero = h('input', { value: ct.hero }), sub = h('input', { value: ct.sub }), cta = h('input', { value: ct.cta });
        const order = h('input', { type: 'url', value: c.page.orderUrl, placeholder: 'https://where-customers-buy' });
        const color = h('input', { type: 'color', value: c.page.color });
        box.append(h('iframe', { src: '/p/' + c.id, title: 'Sales page preview', sandbox: '' }), field('Headline', hero), field('Subtitle', sub), field('Button text', cta), field('Order link', order), field('Color', color),
          button('Save changes', async () => { await api('PATCH', `/campaigns/${c.id}/page`, { hero: hero.value, sub: sub.value, cta: cta.value, orderUrl: order.value, color: color.value }); toast('Saved'); refresh(); }),
          h('p', {}, h('a', { href: '/p/' + c.id, target: '_blank', rel: 'noopener' }, 'Open public page')));
      }
      box.append(button(`${c.page ? 'Regenerate' : 'Generate'} page (${cost('salesPage')} credits)`, async () => { const r = await api('POST', `/campaigns/${c.id}/page`); setCredits(r.credits); refresh(); }, c.page ? 'ghost' : ''));
    }
    if (tab === 'launch') {
      box.append(h('h2', {}, 'Launch on Facebook and Instagram'));
      if (c.launch) {
        box.append(h('p', {}, `Launched: ${c.launch.dailyBudget} ${c.launch.currency}/day for ${c.launch.days} days in ${c.launch.countries.join(', ')}.`), h('span', { class: 'chip warn' }, c.launch.mock ? 'test mode: nothing was published' : 'created paused in Ads Manager, review then activate'));
      } else if (!c.copy.length || !c.images.length) {
        box.append(h('p', { class: 'muted' }, 'Generate copy and images first.'));
      } else {
        const marks = c.copy.map((v, i) => h('input', { type: 'checkbox', checked: i === 0, value: i }));
        const daily = h('input', { type: 'number', min: 1, max: 500, value: 5, step: 1 }), days = h('input', { type: 'number', min: 1, max: 30, value: 7 });
        const countries = h('input', { value: S.cfg.markets[S.user.market].metaCountry, maxlength: 60 });
        box.append(h('p', { class: 'muted' }, 'Pick 2 or 3 texts. Each becomes its own ad, so the optimizer can compare them and pause the weakest.'),
          ...c.copy.map((v, i) => h('div', { class: 'copy' }, h('label', {}, marks[i], h('span', {}, h('strong', {}, v.headline), h('br'), v.text)))),
          h('div', { class: 'row' }, field('Daily budget (' + (S.user.currency || S.cfg.markets[S.user.market].currency) + ')', daily), field('Days', days)), field('Countries (comma separated codes)', countries),
          button('Launch campaign', async () => {
            const r = await api('POST', `/campaigns/${c.id}/launch`, { dailyBudget: +daily.value, days: +days.value, copyIndexes: marks.filter((m) => m.checked).map((m) => +m.value), countries: countries.value.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) });
            toast(r.launch.mock ? 'Launched in test mode' : 'Created in Meta (paused)'); refresh();
          }, 'green'));
      }
    }
    if (tab === 'stats') {
      box.append(h('h2', {}, 'Performance'));
      if (!c.launch) box.append(h('p', { class: 'muted' }, 'Launch the campaign to see results.'));
      else {
        const a = await api('GET', `/campaigns/${c.id}/analytics`);
        const stat = (l, v) => h('div', {}, h('div', { class: 'stat' }, String(v)), h('div', { class: 'muted' }, l));
        box.append(h('div', { class: 'row' }, stat('Impressions', a.impressions), stat('Clicks', a.clicks), stat('CTR %', a.ctr), stat('Spend ' + c.launch.currency, a.spend), stat('Orders', a.orders)));
        if (a.mock) box.append(h('p', { class: 'muted' }, 'Sample numbers (test mode, time runs faster so you can try the optimizer).'));
        box.append(button('Refresh', async () => refresh(), 'ghost'));
        return [box, await optimizerCard(c, refresh)];
      }
    }
    return box;
  }

  async function optimizerCard(c, refresh) {
    const box = h('div', { class: 'card' }, h('h2', {}, 'Ads and auto-optimizer'));
    const o = await api('GET', `/campaigns/${c.id}/ads`);
    if (o.ads.length) {
      const statusChip = (a) => h('span', { class: 'chip ' + (a.status === 'ACTIVE' ? '' : 'warn') }, a.status === 'ACTIVE' ? 'running' : 'paused');
      box.append(h('div', { class: 'scroll' }, h('table', {},
        h('tr', {}, ...['Ad', 'Status', 'CTR %', 'Impressions', 'Clicks', 'Spend'].map((t) => h('th', {}, t))),
        ...o.ads.map((a) => h('tr', {}, h('td', {}, a.headline), h('td', {}, statusChip(a)), h('td', {}, String(a.ctr)), h('td', {}, String(a.impressions)), h('td', {}, String(a.clicks)), h('td', {}, String(a.spend)))))));
    }
    const rec = o.recommendation;
    box.append(h('p', {}, h('strong', {}, rec.action === 'pause' ? 'Suggestion: ' : 'Status: '), rec.reason));
    if (rec.action === 'pause') {
      box.append(button('Pause the weakest ad', async () => {
        const r = await api('POST', `/campaigns/${c.id}/optimize`);
        toast(r.applied ? 'Ad paused' : 'Nothing to change'); refresh();
      }));
    }
    if (o.ads.length) {
      const auto = h('input', { type: 'checkbox', checked: o.autoOptimize });
      auto.addEventListener('change', async () => {
        auto.disabled = true;
        try { await api('PATCH', `/campaigns/${c.id}/optimizer`, { auto: auto.checked }); toast(auto.checked ? 'Auto-optimize on' : 'Auto-optimize off'); }
        catch (e) { auto.checked = !auto.checked; toast(e.message); } finally { auto.disabled = false; }
      });
      const hours = o.everyMinutes >= 60 ? Math.round(o.everyMinutes / 60) + ' hours' : o.everyMinutes + ' minutes';
      box.append(h('div', { class: 'copy', style: 'margin-top:12px' }, h('label', {}, auto,
        h('span', {}, h('strong', {}, 'Auto-optimize'), h('br'), `Every ${hours}, pause the weakest ad when it clearly lags behind. It only pauses ads, never turns anything on and never raises spend, and always keeps at least one ad running.`))));
    }
    if (o.log.length) {
      box.append(h('h2', { style: 'margin-top:16px' }, 'Changes made'), h('ul', {}, ...o.log.map((l) => h('li', {}, `${new Date(l.at).toLocaleString()}: paused "${l.headline}" (${l.by === 'auto' ? 'automatically' : 'by you'})`))));
    }
    return box;
  }

  async function billingView() {
    const led = await api('GET', '/ledger');
    return [
      h('h1', {}, 'Credits'),
      h('div', { class: 'card' }, h('p', {}, h('span', { class: 'stat' }, S.user.credits), ' credits left'),
        h('div', { class: 'row' }, S.cfg.packs.map((p) => h('div', {}, h('strong', {}, p.credits + ' credits'), h('div', { class: 'muted' }, priceFor(p)),
          button('Buy', async () => {
            const r = await api('POST', '/billing/checkout', { packId: p.id });
            if (r.url) location.href = r.url; else { setCredits(r.credits); toast('Credits added (test mode)'); route(); }
          }))))),
      h('div', { class: 'card' }, h('h2', {}, 'History'), h('table', {}, ...led.map((l) => h('tr', {}, h('td', {}, new Date(l.at).toLocaleDateString()), h('td', {}, l.reason), h('td', {}, (l.delta > 0 ? '+' : '') + l.delta))))),
    ];
  }

  function settingsView() {
    const u = S.user;
    const biz = h('input', { value: u.business || '', maxlength: 80 });
    const mk = h('select', {}, ...Object.entries(S.cfg.markets).map(([k, m]) => h('option', { value: k, selected: k === u.market }, `${m.name} (${m.language})`)));
    const lang = h('input', { value: u.language || '', placeholder: 'Leave empty to use the market language', maxlength: 40 });
    const cur = h('input', { value: u.currency || '', placeholder: 'e.g. EUR', maxlength: 3 });
    const brand = h('input', { type: 'color', value: u.brandColor || '#6c7bff' });
    return [h('h1', {}, 'Settings'), h('div', { class: 'card' },
      field('Business name', biz), field('Brand color (used in images and sales pages)', brand), field('Market', mk), field('Ad language override', lang), field('Currency override', cur),
      button('Save', async () => { S.user = await api('PATCH', '/me', { business: biz.value, market: mk.value, language: lang.value, currency: cur.value.toUpperCase(), brandColor: brand.value }); toast('Saved'); }),
      button('Sign out', async () => signOut(), 'ghost'))];
  }

  // ---------- router ----------
  async function route() {
    const hash = location.hash || '#/';
    document.getElementById('nav').hidden = !S.token;
    if (!S.cfg) S.cfg = await fetch('/api/config').then((r) => r.json());
    const b = document.getElementById('banner');
    const modes = Object.entries({ AI: S.cfg.mock.ai, 'Meta ads': S.cfg.mock.meta, Payments: S.cfg.mock.billing }).filter(([, v]) => v).map(([k]) => k);
    b.hidden = !modes.length; b.textContent = modes.length ? 'Test mode, no real calls: ' + modes.join(', ') : '';
    if (!S.token) { $app.replaceChildren(...authView()); return; }
    if (!S.user) { try { S.user = await api('GET', '/me'); } catch (e) { return; } }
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
    $app.replaceChildren(...view);
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
