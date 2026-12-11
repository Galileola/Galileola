// The News section of a stock page: today's news score, what it does to the
// signal, and the scored headlines.
import React from 'react';
import { View, Text, TouchableOpacity, Linking } from 'react-native';
import { C, Card, Eyebrow, ScoreMark, s } from '../ui';
import { num, day, ago, fill } from '../lib/format';
import { NEWS } from '../news/layer';

const open = (url) => { if (url) Linking.openURL(url).catch(() => {}); };

// −1..+1 bar with the ±0.40 thresholds marked.
function Meter({ value }) {
  const v = Math.max(-1, Math.min(1, value || 0));
  const left = 50 + Math.min(0, v) * 50;
  const width = Math.abs(v) * 50;
  return (
    <View style={{ height: 10, backgroundColor: C.sunk, borderRadius: 5, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', left: `${left}%`, width: `${width}%`, top: 0, bottom: 0, backgroundColor: v >= 0 ? C.good : C.bad }} />
      {[-NEWS.strong, 0, NEWS.strong].map((x) => (
        <View key={x} style={{ position: 'absolute', left: `${50 + x * 50}%`, width: 1, top: 0, bottom: 0, backgroundColor: x ? '#8A97AD' : '#5A6782' }} />
      ))}
    </View>
  );
}

export default function NewsCard({ a, t, months }) {
  const nw = a.news;
  if (!nw) return null;
  const dirWord = (d) => (d ? t.dirGood : t.dirBad);
  return (
    <Card>
      <Text style={s.h3}>{t.newsTitle}</Text>
      {nw.level === 'none' ? (
        <Text style={s.body}>{nw.total ? t.newsQuiet : t.newsNone}</Text>
      ) : (
        <>
          <View style={s.row}>
            <Text style={[s.bodyStrong, { color: nw.S <= -NEWS.lean ? C.bad : nw.S >= NEWS.lean ? C.good : C.text }]}>{t.newsLevel[nw.level]}</Text>
            <Text style={s.small}>{fill(t.newsScore, { v: (nw.S > 0 ? '+' : '') + num(nw.S, 2) })}</Text>
          </View>
          <Meter value={nw.S} />
          <View style={s.row}>
            <Text style={s.note}>−1</Text>
            <Text style={s.note}>{fill(t.newsThreshold, { v: num(NEWS.strong, 2) })}</Text>
            <Text style={s.note}>+1</Text>
          </View>
        </>
      )}

      {nw.active ? (
        <View style={s.infoBox}>
          <Text style={s.bodyStrong}>
            {nw.active.changes
              ? fill(t.newsChanged, { dir: dirWord(nw.active.dir), tech: t.action[nw.tech.action], now: t.action[a.signal.action] })
              : fill(t.newsAgrees, { dir: dirWord(nw.active.dir) })}
          </Text>
          {nw.active.day ? <Text style={s.small}>{fill(t.newsWhen, { date: day(nw.active.day, months) })}</Text> : null}
          {nw.active.changes ? <Text style={s.small}>{fill(t.newsHolds, { n: nw.active.daysLeft })}</Text> : null}
          {nw.active.driver ? <Text style={s.small}>{fill(t.newsDriver, { title: nw.active.driver.title })}</Text> : null}
        </View>
      ) : null}
      {nw.pending ? (
        <View style={[s.infoBox, { backgroundColor: '#2E2B3F' }]}>
          <Text style={s.bodyStrong}>{fill(t.newsPending, { dir: dirWord(nw.pending.dir) })}</Text>
        </View>
      ) : null}
      {nw.mode === 'show' && nw.withNews.by === 'news' ? (
        <Text style={s.small}>{fill(t.newsShowOnly, { action: t.action[nw.withNews.action] })}</Text>
      ) : null}

      {nw.items.length > 0 && <Eyebrow color={C.muted}>{t.newsLatest.toUpperCase()}</Eyebrow>}
      {nw.items.slice(0, 10).map((it) => (
        <TouchableOpacity key={it.id} role="link" aria-label={it.title} onPress={() => open(it.link)} style={{ gap: 3 }}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <ScoreMark score={it.score} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[s.small, { color: C.text, opacity: (it.rel ?? 1) < 0.5 ? 0.7 : 1 }]}>{it.title}</Text>
              <Text style={s.note}>
                {ago(it.t, t)} · {it.pub}{it.why ? ` · ${it.why}` : ''}{(it.rel ?? 1) < 0.5 ? ` · ${t.newsLowWeight}` : ''}
              </Text>
            </View>
          </View>
        </TouchableOpacity>
      ))}
      <Text style={s.note}>
        {nw.reader === 'claude' ? t.readerClaude : nw.reader === 'mixed' ? t.readerMixed : t.readerWords} {t.newsHow}
      </Text>
    </Card>
  );
}
