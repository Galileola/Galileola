import React from 'react';
import { View, Text } from 'react-native';
import { C, Card, Button, Badge, NewsTag, s } from '../ui';
import { money, pct, day, fill } from '../lib/format';
import { outcomeOf } from '../lib/store';

export default function Record({ lang, state, results, onClear }) {
  const t = lang.ui;
  const rows = state.journal.map((j) => {
    const r = results[j.symbol];
    return { j, o: r && r.status === 'ok' ? outcomeOf(j, r.analysis.prices) : null };
  });
  const judged = rows.filter((r) => r.o && r.o.judged);
  const right = judged.filter((r) => r.o.right).length;
  // AI calls and news calls are scored separately.
  const tally = (by) => {
    const js = judged.filter((r) => (r.j.by || 'ai') === by);
    return js.length ? fill(t.rightOf, { right: js.filter((r) => r.o.right).length, n: js.length }) : t.noneYet;
  };

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <Text style={s.heading}>{t.journalTitle}</Text>
        <Text style={s.body}>{t.journalIntro}</Text>
      </View>
      {judged.length > 0 && (
        <Card>
          <Text style={s.title}>{fill(t.journalSummary, { n: judged.length, right, pct: pct(right / judged.length, 0) })}</Text>
          <Text style={s.small}>{fill(t.journalSplit, { ai: tally('ai'), news: tally('news') })}</Text>
        </Card>
      )}
      {!rows.length && <Text style={s.body}>{t.journalEmpty}</Text>}
      {rows.map(({ j, o }) => (
        <Card key={j.id} style={{ gap: 7 }}>
          <View style={s.row}>
            <Text style={s.h3}>{j.symbol}</Text>
            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              {j.by === 'news' ? <NewsTag t={t} /> : null}
              <Badge action={j.action} t={t} />
            </View>
          </View>
          <Text style={s.small}>{day(j.day, lang.months)} · {fill(t.at, { price: money(j.price, j.cur) })}</Text>
          {o && (
            <View style={s.row}>
              <Text style={s.small}>
                {t.journalSince}: <Text style={{ color: o.now >= 0 ? C.good : C.bad, fontWeight: '700' }}>{pct(o.now, 1, true)}</Text>
                {o.judged ? <Text>{'  ·  '}{t.journalAfter}: <Text style={{ color: C.text, fontWeight: '700' }}>{pct(o.after, 1, true)}</Text></Text> : null}
              </Text>
              <Text style={[s.small, { fontWeight: '800', color: !o.judged ? C.muted : o.right ? C.good : C.bad }]}>
                {!o.judged ? t.journalWaiting : o.right ? t.journalRight : t.journalWrong}
              </Text>
            </View>
          )}
        </Card>
      ))}
      {rows.length > 0 && <Button kind="ghost" label={t.journalClear} onPress={onClear} />}
    </View>
  );
}
