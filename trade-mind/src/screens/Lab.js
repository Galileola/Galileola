import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { C, Card, Eyebrow, s } from '../ui';
import { pct, fill } from '../lib/format';
import { expertName, expertText } from '../lib/labels';

const KINDS = ['cross', 'above', 'momentum', 'breakout', 'rsi', 'bollinger', 'macd', 'calm', 'ml', 'hold', 'cash'];

export default function Lab({ lang, state, results, onOpen }) {
  const t = lang.ui;
  const all = state.watchlist.map((sym) => results[sym]).filter((r) => r && r.status === 'ok').map((r) => r.analysis);
  // New listings have no tested record yet.
  const done = all.filter((a) => a.backtest);
  const fresh = all.filter((a) => !a.backtest);
  const wins = done.filter((a) => a.backtest.ai.sharpe > a.backtest.hold.sharpe).length;
  // The full list of experts, in a fixed order.
  const roster = done[0] && done[0].experts.length ? KINDS.flatMap((k) => done[0].experts.filter((e) => e.kind === k).sort((a, b) => (a.params[0] || 0) - (b.params[0] || 0))) : [];

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <Text style={s.heading}>{t.labTitle}</Text>
        <Text style={s.body}>{t.labIntro}</Text>
      </View>

      {t.steps.map(([title, text], i) => (
        <Card key={i} style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: C.goldInk, fontWeight: '900' }}>{i + 1}</Text>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={s.h3}>{title}</Text>
            <Text style={s.body}>{text}</Text>
          </View>
        </Card>
      ))}

      <Card style={{ borderColor: '#6B5A35' }}>
        <Eyebrow>{t.honestTitle.toUpperCase()}</Eyebrow>
        <Text style={s.body}>{t.honestText}</Text>
      </Card>

      <Card style={{ borderColor: '#6B5A35' }}>
        <Eyebrow>{t.newsHonestTitle.toUpperCase()}</Eyebrow>
        <Text style={s.body}>{t.newsHonestText}</Text>
      </Card>

      {done.length > 0 && (
        <Card>
          <Text style={s.h3}>{t.boardTitle}</Text>
          <Text style={s.note}>{t.boardNote}</Text>
          <View style={s.table}>
            <View style={[s.trow, s.thead]}>
              <Text style={[s.tcell, s.tfirst, s.th, { flex: 1.2 }]}>{t.colStock}</Text>
              <Text style={[s.tcell, s.th]}>{t.colAi}</Text>
              <Text style={[s.tcell, s.th]}>{t.colHold}</Text>
              <Text style={[s.tcell, s.th, { flex: 1.6 }]} numberOfLines={1}>{t.colDrop}</Text>
            </View>
            {done.map((a, i) => {
              const b = a.backtest;
              return (
                <TouchableOpacity key={a.symbol} onPress={() => onOpen(a.symbol)} role="link" aria-label={a.symbol}>
                  <View style={[s.trow, i % 2 === 1 && { backgroundColor: C.sunk }]}>
                    <Text style={[s.tcell, s.tfirst, s.td, { fontWeight: '700', flex: 1.2 }]} numberOfLines={1}>{a.symbol}{a.mode === 'young' ? '*' : ''}</Text>
                    <Text style={[s.tcell, s.td, b.ai.cagr > b.hold.cagr && s.win]}>{pct(b.ai.cagr)}</Text>
                    <Text style={[s.tcell, s.td, b.hold.cagr >= b.ai.cagr && s.win]}>{pct(b.hold.cagr)}</Text>
                    <Text style={[s.tcell, s.td, { flex: 1.6, fontSize: 12 }]} numberOfLines={1}>{pct(b.ai.maxDD, 0)} / {pct(b.hold.maxDD, 0)}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={s.bodyStrong}>{fill(t.boardSummary, { n: wins, total: done.length })}</Text>
          {done.some((a) => a.mode === 'young') ? <Text style={s.note}>{t.boardYoung}</Text> : null}
          {fresh.length ? <Text style={s.note}>{fill(t.boardNew, { list: fresh.map((a) => a.symbol).join(', ') })}</Text> : null}
        </Card>
      )}

      {roster.length > 0 && (
        <Card>
          <Text style={s.h3}>{t.expertsTitle}</Text>
          {roster.map((e) => (
            <View key={e.id} style={{ gap: 2 }}>
              <Text style={s.bodyStrong}>{expertName(t, e)}</Text>
              <Text style={s.small}>{expertText(t, e)}</Text>
            </View>
          ))}
        </Card>
      )}
    </View>
  );
}
