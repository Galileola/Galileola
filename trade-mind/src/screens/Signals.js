import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';
import { C, Card, Button, Badge, Pill, NewsTag, EnvTag, Row, Eyebrow, s } from '../ui';
import { money, pct, day, fill } from '../lib/format';
import { errorText, brokerErrorText } from '../lib/labels';
import { AI_STOCKS, NEW_LISTINGS } from '../config';
import { isWeb } from '../data/source';
import { positionOf, qtyText } from '../broker/match';

// The connected Trading 212 account at a glance.
function AccountStrip({ broker, t }) {
  const T = t.broker;
  const sum = broker.summary;
  if (!broker.supported || broker.status === 'off') return null;
  const pl = sum && sum.investments ? sum.investments.unrealizedProfitLoss : NaN;
  return (
    <Card style={{ gap: 7 }}>
      <View style={s.row}>
        <Eyebrow>{T.title.toUpperCase()}</Eyebrow>
        <EnvTag env={broker.env} t={t} />
      </View>
      {sum ? (
        <>
          <Row label={T.total} value={money(sum.totalValue, sum.currency)} strong />
          <Row label={T.cash} value={money(sum.cash.availableToTrade, sum.currency)} />
          {Number.isFinite(pl) ? <Row label={T.pl} value={(pl >= 0 ? '▲ +' : '▼ ') + money(pl, sum.currency)} /> : null}
          <Text style={s.note}>{fill(T.positionsN, { n: broker.positions.length })}</Text>
        </>
      ) : null}
      {broker.error ? <Text style={[s.small, { color: C.bad }]}>{brokerErrorText(t, broker.error)}</Text> : null}
    </Card>
  );
}

const latestDay = (results) => Math.max(...Object.values(results).map((r) => (r.analysis ? r.analysis.date : -Infinity)));

function StockCard({ symbol, result, t, months, onOpen, owned }) {
  if (!result || result.status === 'loading') {
    return (
      <Card style={{ gap: 6 }}>
        <View style={s.row}>
          <Text style={s.h3}>{symbol}</Text>
          <Text style={s.small}>{t.learning}</Text>
        </View>
      </Card>
    );
  }
  if (result.status === 'error') {
    return (
      <TouchableOpacity role="button" aria-label={symbol} onPress={() => onOpen(symbol)}>
        <Card style={{ gap: 6 }}>
          <View style={s.row}>
            <Text style={s.h3}>{symbol}</Text>
            <Text style={[s.small, { color: C.bad, flexShrink: 1, textAlign: 'right' }]}>{errorText(t, symbol, result)}</Text>
          </View>
        </Card>
      </TouchableOpacity>
    );
  }
  const a = result.analysis;
  const { c } = a.prices;
  const last = c.length - 1;
  const change = c[last] / c[last - 1] - 1;
  const bt = a.backtest;
  // A record shorter than a year says little; don't headline it.
  const edge = bt && bt.ai.years >= 1 ? bt.ai.cagr - bt.hold.cagr : null;
  const nw = a.news;
  const lean = nw && nw.level !== 'none' && nw.level !== 'neutral' ? nw.level : null;
  return (
    <TouchableOpacity role="button" aria-label={`${symbol} ${t.action[a.signal.action]}`} onPress={() => onOpen(symbol)}>
      <Card style={{ gap: 9 }}>
        <View style={s.row}>
          <View style={{ flexShrink: 1 }}>
            <Text style={s.h3}>{symbol}</Text>
            <Text style={s.small} numberOfLines={1}>{a.name}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            {a.signal.by === 'news' ? <NewsTag t={t} /> : null}
            <Badge action={a.signal.action} t={t} />
          </View>
        </View>
        {owned ? <Text style={[s.small, { color: C.gold, fontWeight: '700' }]}>{fill(t.broker.youOwn, { q: qtyText(owned) })}</Text> : null}
        <View style={s.row}>
          <Text style={s.bodyStrong}>
            {money(a.signal.price, a.currency)}{'  '}
            <Text style={{ color: change >= 0 ? C.good : C.bad, fontSize: 14 }}>{pct(change, 2, true)}</Text>
          </Text>
          <Text style={s.small}>
            {a.mode === 'new' ? fill(t.newListingShort, { n: a.history.days })
              : a.mode === 'young' ? fill(t.youngShort, { n: a.history.days })
              : fill(t.vote, { n: Math.round(a.signal.vote * 100) })}
          </Text>
        </View>
        <View style={s.row}>
          <Text style={s.small}>{fill(a.signal.inMarket ? t.inSince : t.outSince, { date: day(a.signal.since, months) })}</Text>
          {edge !== null ? (
            <Text style={s.small}>
              {t.vsHold}: <Text style={{ color: edge >= 0 ? C.good : C.bad, fontWeight: '700' }}>{fill(t.perYear, { v: pct(edge, 1, true) })}</Text>
            </Text>
          ) : a.mode === 'new' ? (
            <Text style={s.small}>{fill(t.sinceListing, { v: pct(c[last] / a.history.firstClose - 1, 0, true) })}</Text>
          ) : null}
        </View>
        {lean ? (
          <Text style={[s.small, { color: /Bad/i.test(lean) || lean === 'bad' ? C.bad : C.good, fontWeight: '700' }]}>
            {t.newsLean[lean]}{nw.pending ? ` · ${t.newsPendingShort}` : ''}
          </Text>
        ) : null}
        {a.live && a.live.open ? <Text style={s.note}>{fill(t.marketOpen, { price: money(a.live.price, a.currency) })}</Text> : null}
        {result.stale ? <Text style={s.note}>{fill(t.offline, { date: day(Math.floor(result.at / 86400000), months) })}</Text> : null}
      </Card>
    </TouchableOpacity>
  );
}

export default function Signals({ lang, state, results, onOpen, onRefresh, refreshing, onAdd, universe, broker }) {
  const t = lang.ui;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const asOf = latestDay(results);
  // Shares owned in the connected account, by the app's ticker.
  const ownedOf = (sym) => {
    if (!broker || broker.status === 'off' || !broker.index) return 0;
    const r = results[sym];
    const inst = broker.matchFor(sym, r && r.analysis ? r.analysis.currency : '');
    const p = inst && positionOf(broker.positions, inst.ticker);
    return p ? Number(p.quantity) : 0;
  };

  const add = async (raw) => {
    const sym = (raw ?? text).trim().toUpperCase();
    if (!sym) return;
    setBusy(true);
    setMsg(null);
    const res = await onAdd(sym);
    setBusy(false);
    if (res.ok) setText('');
    else setMsg({ ...res, sym });
  };

  const missing = universe.filter((u) => !state.watchlist.includes(u.s));
  // AI stocks not on the list yet (on the web, only those with published data).
  const published = new Set(universe.map((u) => u.s));
  const aiChoices = AI_STOCKS.filter((sym) => !state.watchlist.includes(sym) && (!isWeb || !universe.length || published.has(sym)));
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <Text style={s.heading}>{t.signalsTitle}</Text>
        <Text style={s.body}>{t.signalsIntro}</Text>
      </View>
      <View style={s.row}>
        <Text style={s.small}>{Number.isFinite(asOf) ? fill(t.asOf, { date: day(asOf, lang.months) }) : ' '}</Text>
        <Button small kind="secondary" label={refreshing ? t.updating : '↻ ' + t.refresh} onPress={onRefresh} disabled={refreshing} />
      </View>

      <AccountStrip broker={broker} t={t} />
      {!state.watchlist.length && <Text style={s.body}>{t.emptyList}</Text>}
      {state.watchlist.map((sym) => (
        <StockCard key={sym} symbol={sym} result={results[sym]} t={t} months={lang.months} onOpen={onOpen} owned={ownedOf(sym)} />
      ))}

      <Card>
        <Text style={s.h3}>{t.addTitle}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={text} onChangeText={setText} placeholder={t.addPlaceholder} placeholderTextColor="#7C8AA3"
            autoCapitalize="characters" autoCorrect={false} onSubmitEditing={() => add()} returnKeyType="done"
            aria-label={t.addTitle} style={[s.input, { flex: 1 }]} />
          <Button label={busy ? t.adding : t.add} onPress={() => add()} disabled={busy || !text.trim()} />
        </View>
        {msg && (
          <Text style={[s.small, { color: msg.code === 'already' ? C.soft : C.bad }]}>
            {fill(t[msg.code === 'already' ? 'already' : msg.code === 'web-missing' ? 'webMissing' : msg.code === 'short' ? 'tooShort' : 'notFound'], { s: msg.sym, have: msg.have, need: msg.need })}
          </Text>
        )}
        {(msg && msg.code === 'web-missing' ? missing : []).length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {missing.map((u) => <Pill key={u.s} label={u.s} onPress={() => add(u.s)} />)}
          </View>
        )}
      </Card>
      {aiChoices.length > 0 && (
        <Card>
          <Text style={s.h3}>{t.aiTitle}</Text>
          <Text style={s.small}>{t.aiNote}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {aiChoices.map((sym) => (
              <Pill key={sym} label={NEW_LISTINGS.includes(sym) ? `${sym} · ${t.newMark}` : sym} onPress={() => !busy && add(sym)} />
            ))}
          </View>
        </Card>
      )}
      <Text style={s.note}>{t.shortDisclaimer}</Text>
    </View>
  );
}
