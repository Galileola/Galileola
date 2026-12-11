import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';
import { C, Card, Button, Badge, Pill, s } from '../ui';
import { money, pct, day, fill } from '../lib/format';
import { errorText } from '../lib/labels';

const latestDay = (results) => Math.max(...Object.values(results).map((r) => (r.analysis ? r.analysis.date : -Infinity)));

function StockCard({ symbol, result, t, months, onOpen }) {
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
  const { t: days, c } = a.prices;
  const last = c.length - 1;
  const change = c[last] / c[last - 1] - 1;
  const edge = a.backtest.ai.cagr - a.backtest.hold.cagr;
  return (
    <TouchableOpacity role="button" aria-label={`${symbol} ${t.action[a.signal.action]}`} onPress={() => onOpen(symbol)}>
      <Card style={{ gap: 9 }}>
        <View style={s.row}>
          <View style={{ flexShrink: 1 }}>
            <Text style={s.h3}>{symbol}</Text>
            <Text style={s.small} numberOfLines={1}>{a.name}</Text>
          </View>
          <Badge action={a.signal.action} t={t} />
        </View>
        <View style={s.row}>
          <Text style={s.bodyStrong}>
            {money(a.signal.price, a.currency)}{'  '}
            <Text style={{ color: change >= 0 ? C.good : C.bad, fontSize: 14 }}>{pct(change, 2, true)}</Text>
          </Text>
          <Text style={s.small}>{fill(t.vote, { n: Math.round(a.signal.vote * 100) })}</Text>
        </View>
        <View style={s.row}>
          <Text style={s.small}>{fill(a.signal.inMarket ? t.inSince : t.outSince, { date: day(a.signal.since, months) })}</Text>
          <Text style={s.small}>
            {t.vsHold}: <Text style={{ color: edge >= 0 ? C.good : C.bad, fontWeight: '700' }}>{fill(t.perYear, { v: pct(edge, 1, true) })}</Text>
          </Text>
        </View>
        {a.live && a.live.open ? <Text style={s.note}>{fill(t.marketOpen, { price: money(a.live.price, a.currency) })}</Text> : null}
        {result.stale ? <Text style={s.note}>{fill(t.offline, { date: day(Math.floor(result.at / 86400000), months) })}</Text> : null}
      </Card>
    </TouchableOpacity>
  );
}

export default function Signals({ lang, state, results, onOpen, onRefresh, refreshing, onAdd, universe }) {
  const t = lang.ui;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const asOf = latestDay(results);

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

      {!state.watchlist.length && <Text style={s.body}>{t.emptyList}</Text>}
      {state.watchlist.map((sym) => (
        <StockCard key={sym} symbol={sym} result={results[sym]} t={t} months={lang.months} onOpen={onOpen} />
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
      <Text style={s.note}>{t.shortDisclaimer}</Text>
    </View>
  );
}
