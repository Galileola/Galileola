import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, StatusBar, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import CONTENT, { LANG_ORDER } from './src/content';
import { C, Pill } from './src/ui';
import { BENCHMARK, DEFAULT_WATCHLIST } from './src/config';
import { analyze } from './src/engine/index.js';
import { applyNews } from './src/news/layer.js';
import { loadBars, loadNews, forgetBars, forgetNews, cleanSymbol, isWeb, webUniverse } from './src/data/source';
import { loadState, saveState, freshState, recordSignal, logOrder } from './src/lib/store';
import { useBroker } from './src/broker/useBroker';
import Signals from './src/screens/Signals';
import Stock from './src/screens/Stock';
import Lab from './src/screens/Lab';
import Record from './src/screens/Record';
import Settings from './src/screens/Settings';

const TABS = [['signals', '◆'], ['lab', '◎'], ['record', '☰'], ['settings', '⚙︎']];
const tick = () => new Promise((r) => setTimeout(r, 0));
const optionsOf = (st) => ({ style: st.style, cost: st.cost / 100, account: st.account, riskPct: st.riskPct });

export default function App() {
  const [state, setState] = useState(freshState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState('signals');
  const [open, setOpen] = useState(null);
  const [results, setResults] = useState({});
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const [refreshing, setRefreshing] = useState(false);
  const [universe, setUniverse] = useState([]);
  const bars = useRef({});
  const news = useRef({});
  const bench = useRef(null);
  const scroll = useRef(null);
  const busy = useRef(false);

  const commit = useCallback((change) => {
    const next = typeof change === 'function' ? change(stateRef.current) : { ...stateRef.current, ...change };
    stateRef.current = next;
    setState(next);
  }, []);

  // Trading 212 (phone app only). Orders sent are logged on the device.
  const onLog = useCallback((entry) => commit((p) => ({ ...p, orders: logOrder(p.orders, entry) })), [commit]);
  const broker = useBroker({ onLog });
  const currencies = () => Object.values(resultsRef.current).filter((r) => r.status === 'ok').map((r) => r.analysis.currency);

  // Runs the AI on one stock from its saved prices, then lets the news layer
  // look at the latest headlines.
  const compute = (sym, entry, st) => {
    let a = analyze(entry.bars, sym === BENCHMARK ? null : bench.current && bench.current.bars, optionsOf(st));
    if (a.error) return { status: 'error', code: a.error, have: a.have, need: a.need };
    const n = news.current[sym];
    if (n) a = applyNews(a, n.items, { mode: st.news || 'adjust' });
    return { status: 'ok', analysis: a, at: entry.at, stale: !!entry.stale };
  };
  // Fetches headlines for the list (after the prices, so signals show first).
  const loadAllNews = async (syms, force) => {
    if ((stateRef.current.news || 'adjust') === 'off') return;
    for (const sym of syms) {
      const entry = bars.current[sym];
      if (!entry) continue;
      try { news.current[sym] = await loadNews(sym, entry.bars.name, { force }); } catch (e) { continue; }
      if (!bars.current[sym]) continue;
      show(sym, compute(sym, bars.current[sym], stateRef.current));
      await tick();
    }
  };
  const show = (sym, res) => {
    setResults((r) => ({ ...r, [sym]: res }));
    if (res.status === 'ok') commit((p) => ({ ...p, journal: recordSignal(p.journal, res.analysis) }));
  };

  const loadAll = useCallback(async (force) => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(true);
    try { bench.current = await loadBars(BENCHMARK, { force }); } catch (e) { bench.current = null; }
    for (const sym of stateRef.current.watchlist) {
      setResults((r) => ({ ...r, [sym]: r[sym] && r[sym].status === 'ok' ? r[sym] : { status: 'loading' } }));
      try {
        const entry = sym === BENCHMARK && bench.current ? bench.current : await loadBars(sym, { force });
        bars.current[sym] = entry;
        await tick();
        show(sym, compute(sym, entry, stateRef.current));
      } catch (e) {
        setResults((r) => ({ ...r, [sym]: { status: 'error', code: e.code || 'load' } }));
      }
      await tick();
    }
    await loadAllNews(stateRef.current.watchlist, force);
    setRefreshing(false);
    busy.current = false;
  }, []);

  useEffect(() => {
    loadState().then((loaded) => { stateRef.current = loaded; setState(loaded); setReady(true); });
    if (isWeb) webUniverse().then(setUniverse);
  }, []);
  useEffect(() => { if (ready) saveState(state); }, [state, ready]);
  useEffect(() => { if (ready) loadAll(false); }, [ready, loadAll]);
  // Once prices are in (or right after connecting), read the account and the
  // currency rates needed to size orders.
  const curKey = [...new Set(currencies())].sort().join(',');
  useEffect(() => {
    if (broker.status === 'on' && !refreshing) broker.refresh({ currencies: currencies() });
  }, [broker.status, refreshing, curKey]);
  const refreshAll = () => {
    loadAll(true);
    if (broker.status !== 'off') broker.refresh({ force: true, currencies: currencies() });
  };

  // Settings that change the AI's maths: re-run it on the prices already loaded.
  const settingsKey = `${state.style}|${state.cost}|${state.account}|${state.riskPct}|${state.news}`;
  const firstKey = useRef(null);
  useEffect(() => {
    if (!ready) return;
    if (firstKey.current === null) { firstKey.current = settingsKey; return; }
    let live = true;
    (async () => {
      for (const sym of stateRef.current.watchlist) {
        const entry = bars.current[sym];
        if (!entry) continue;
        await tick();
        if (!live) return;
        show(sym, compute(sym, entry, stateRef.current));
      }
      // Turning the news back on: fetch any headlines not loaded yet.
      const missing = stateRef.current.watchlist.filter((sym) => !news.current[sym]);
      if (live && missing.length) loadAllNews(missing, false);
    })();
    return () => { live = false; };
  }, [settingsKey, ready]);

  const addStock = async (raw) => {
    const sym = cleanSymbol(raw);
    if (stateRef.current.watchlist.includes(sym)) return { ok: false, code: 'already' };
    try {
      const entry = await loadBars(sym, { force: true });
      const res = compute(sym, entry, stateRef.current);
      if (res.status === 'error') return { ok: false, ...res };
      bars.current[sym] = entry;
      commit((p) => ({ ...p, watchlist: [...p.watchlist, sym] }));
      show(sym, res);
      loadAllNews([sym], true);
      return { ok: true };
    } catch (e) {
      return { ok: false, code: e.code === 'web-missing' ? 'web-missing' : 'not-found' };
    }
  };

  const removeStock = (sym) => {
    commit((p) => ({ ...p, watchlist: p.watchlist.filter((x) => x !== sym) }));
    setResults((r) => { const n = { ...r }; delete n[sym]; return n; });
    delete bars.current[sym];
    delete news.current[sym];
    forgetNews(sym);
    if (sym !== BENCHMARK) forgetBars(sym);
    setOpen(null);
  };

  const scrollTop = () => { if (scroll.current) scroll.current.scrollTo({ y: 0, animated: false }); };
  const go = (next) => { setTab(next); setOpen(null); scrollTop(); };
  const openStock = (sym) => { setTab('signals'); setOpen(sym); scrollTop(); };

  const lang = CONTENT[state.lang] || CONTENT.en;
  const t = lang.ui;
  const shared = { lang, state, results, broker };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={st.safe} edges={['top', 'left', 'right', 'bottom']}>
        <StatusBar barStyle="light-content" />
        <KeyboardAvoidingView style={st.frame} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={st.header}>
            <View style={{ flexShrink: 1 }}>
              <Text style={st.logo}>◆ TRADE MIND</Text>
              <Text style={st.tagline}>{t.tagline}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {LANG_ORDER.map((code) => (
                <Pill key={code} label={CONTENT[code].label} active={state.lang === code} onPress={() => commit({ lang: code })} />
              ))}
            </View>
          </View>

          <ScrollView ref={scroll} contentContainerStyle={st.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
            {tab === 'signals' && !open && (
              <Signals {...shared} onOpen={openStock} onRefresh={refreshAll} refreshing={refreshing} onAdd={addStock} universe={universe} />
            )}
            {tab === 'signals' && open && (
              <Stock {...shared} symbol={open} result={results[open]} onBack={() => { setOpen(null); scrollTop(); }} onRemove={removeStock} onOpenSettings={() => go('settings')} />
            )}
            {tab === 'lab' && <Lab {...shared} onOpen={openStock} />}
            {tab === 'record' && <Record {...shared} onClear={() => commit({ journal: [] })} />}
            {tab === 'settings' && (
              <Settings {...shared} update={commit}
                onResetList={() => { commit({ watchlist: [...DEFAULT_WATCHLIST] }); go('signals'); setTimeout(() => loadAll(false), 0); }} />
            )}
          </ScrollView>

          <View style={st.nav}>
            {TABS.map(([id, icon]) => (
              <TouchableOpacity key={id} role="tab" aria-label={t.tabs[id]} aria-selected={tab === id} style={st.navItem} onPress={() => go(id)}>
                <Text style={[st.navIcon, { color: tab === id ? C.gold : '#93A2BA' }]}>{icon}</Text>
                <Text style={{ color: tab === id ? C.gold : '#93A2BA', fontSize: 11 }} numberOfLines={1}>{t.tabs[id]}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  frame: { flex: 1, width: '100%', maxWidth: 720, alignSelf: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft, gap: 10 },
  logo: { color: C.gold, fontWeight: '900', fontSize: 18, letterSpacing: 1 },
  tagline: { color: C.muted, fontSize: 12, marginTop: 2 },
  content: { padding: 16, paddingBottom: 30 },
  nav: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.lineSoft, backgroundColor: '#0B1320', paddingTop: 7, paddingBottom: 6 },
  navItem: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 2 },
  navIcon: { fontSize: 18, lineHeight: 22 },
});
