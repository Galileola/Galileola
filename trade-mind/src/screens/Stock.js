import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { C, Card, Button, Badge, NewsTag, Eyebrow, Row, Compare, s } from '../ui';
import Chart, { Legend } from '../components/Chart';
import NewsCard from '../components/NewsCard';
import BrokerCard from '../components/BrokerCard';
import { money, pct, num, times, day, fill } from '../lib/format';
import { expertName, expertText, errorText } from '../lib/labels';

export default function Stock({ lang, state, result, symbol, onBack, onRemove, broker, onOpenSettings }) {
  const t = lang.ui;
  const M = lang.months;
  const back = (
    <TouchableOpacity role="button" aria-label={t.back} onPress={onBack} style={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
      <Text style={{ color: C.gold, fontWeight: '700', fontSize: 15 }}>{t.back}</Text>
    </TouchableOpacity>
  );
  if (!result || result.status !== 'ok') {
    return (
      <View style={{ gap: 14 }}>
        {back}
        <Text style={s.heading}>{symbol}</Text>
        <Text style={s.body}>{result && result.status === 'error' ? errorText(t, symbol, result) : t.learning}</Text>
        <Button kind="ghost" label={fill(t.remove, { s: symbol })} onPress={() => onRemove(symbol)} />
      </View>
    );
  }

  const a = result.analysis;
  const sig = a.signal;
  const cur = a.currency;
  const bt = a.backtest;
  const pts = a.chart;
  const days = pts.map((p) => p.day);
  const markers = [];
  pts.forEach((p, i) => { if (i && p.in !== pts[i - 1].in) markers.push({ i, type: p.in ? 'buy' : 'sell' }); });
  const isNew = a.mode === 'new';
  const better = bt && bt.ai.sharpe > bt.hold.sharpe;
  const shortRecord = bt && bt.ai.years < 1;
  const topExperts = a.experts.filter((e) => e.weight >= 0.02).slice(0, 6);
  const factors = a.learner ? a.learner.contributions.slice(0, 4) : [];
  const h = a.history;
  const hi = (x, y, more = true) => (x === y ? null : (x > y) === more ? 'a' : 'b');

  return (
    <View style={{ gap: 14 }}>
      {back}
      <View style={{ gap: 2 }}>
        <Text style={s.heading}>{a.symbol}</Text>
        <Text style={s.small}>{a.name}{a.exchange ? ` · ${a.exchange}` : ''}</Text>
      </View>

      {isNew || a.mode === 'young' ? (
        <Card style={{ borderColor: '#6B5A35' }}>
          <Eyebrow>{(isNew ? t.newTitle : t.youngTitle).toUpperCase()}</Eyebrow>
          <Text style={s.body}>{fill(isNew ? t.newText : t.youngText, { date: day(h.listed, M), n: h.days, need: h.need })}</Text>
        </Card>
      ) : null}

      <Card>
        <View style={s.row}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Badge action={sig.action} t={t} big />
            {sig.by === 'news' ? <NewsTag t={t} /> : null}
          </View>
          {Number.isFinite(sig.vote) ? <Text style={s.small}>{fill(t.vote, { n: Math.round(sig.vote * 100) })}</Text> : null}
        </View>
        <Text style={s.bodyStrong}>{sig.by === 'news' ? t.newsActionHelp[sig.action] : isNew ? t.newActionHelp[sig.action] : t.actionHelp[sig.action]}</Text>
        {sig.by === 'news' ? <Text style={s.small}>{fill(t.newsChangedShort, { tech: t.action[sig.techAction] })}</Text> : null}
        <Row label={t.lastClose + ` (${day(a.date, M)})`} value={money(sig.price, cur)} strong />
        {a.live && a.live.open ? <Row label={t.livePrice} value={money(a.live.price, cur)} /> : null}
        <Text style={s.small}>{fill(sig.inMarket ? t.inSince : t.outSince, { date: day(sig.since, M) })}</Text>
      </Card>

      <Card>
        <Eyebrow>{t.planTitle.toUpperCase()}</Eyebrow>
        {sig.inMarket ? (
          <>
            <Row label={t.planStop} value={money(sig.stop, cur)} strong />
            <Text style={s.note}>{t.planStopNote}</Text>
            {sig.shares > 0 ? (
              <>
                <Row label={t.planSize} value={fill(t.planShares, { n: sig.shares, cost: money(sig.cost, cur) })} strong />
                <Text style={s.note}>{fill(t.planRisk, { risk: money(sig.risk, cur), pct: pct(sig.risk / state.account, 1), account: money(state.account, cur, 0) })}</Text>
              </>
            ) : <Text style={s.small}>{t.planNone}</Text>}
          </>
        ) : <Text style={s.body}>{t.planWait}</Text>}
      </Card>

      <BrokerCard key={a.symbol} broker={broker} a={a} state={state} t={t} onOpenSettings={onOpenSettings} />

      <Card>
        <Text style={s.h3}>{isNew ? t.chartPriceNew : t.chartPrice}</Text>
        <Legend items={[{ label: isNew ? t.ruleIn : t.inMarket, shade: true }]} />
        <Chart
          days={days}
          series={[{ key: 'price', label: a.symbol, color: C.price, values: pts.map((p) => p.price) }]}
          shade={pts.map((p) => p.in)}
          markers={markers}
          log
          formatY={(v, axis) => money(v, cur, axis ? 0 : 2)}
          formatX={(d) => day(d, M)}
          tip={(i) => (isNew ? (pts[i].in ? t.ruleIn : t.ruleOut) : pts[i].in ? t.inMarket : t.outMarket)}
        />
        <Text style={s.note}>{isNew ? t.chartPriceNoteNew : t.chartPriceNote}</Text>
      </Card>

      <NewsCard a={a} t={t} months={M} />

      {bt && (<>
      <Card>
        <Text style={s.h3}>{t.chartGrowth}</Text>
        <Legend items={[{ label: t.seriesAi, color: C.ai }, { label: t.seriesHold, color: C.hold }]} />
        <Chart
          days={days}
          series={[
            { key: 'ai', label: t.seriesAi, color: C.ai, values: pts.map((p) => p.ai) },
            { key: 'hold', label: t.seriesHold, color: C.hold, values: pts.map((p) => p.hold) },
          ]}
          log
          formatY={(v) => times(v)}
          formatX={(d) => day(d, M)}
          endLabel={(sr) => times(sr.values[sr.values.length - 1])}
        />
        <Text style={s.note}>{t.chartGrowthNote}</Text>
      </Card>

      <Card>
        <Text style={s.h3}>{fill(t.recordTitle, { s: a.symbol })}</Text>
        <Text style={s.note}>{fill(t.recordNote, { from: day(bt.from, M), to: day(bt.to, M), cost: pct(a.options.cost, 2) })}</Text>
        <Compare
          head={['', t.colAi, t.colHold]}
          rows={[
            [t.rowYear, pct(bt.ai.cagr), pct(bt.hold.cagr), hi(bt.ai.cagr, bt.hold.cagr)],
            [t.rowTotal, pct(bt.ai.total, 0), pct(bt.hold.total, 0), hi(bt.ai.total, bt.hold.total)],
            [t.rowDrop, pct(bt.ai.maxDD, 0), pct(bt.hold.maxDD, 0), hi(bt.ai.maxDD, bt.hold.maxDD)],
            [t.rowSharpe, num(bt.ai.sharpe), num(bt.hold.sharpe), hi(bt.ai.sharpe, bt.hold.sharpe)],
            [t.rowTime, pct(bt.exposure, 0), '100%', null],
            [t.rowTrades, String(bt.trades.count), '1', null],
            [t.rowWins, pct(bt.trades.winRate, 0), '—', null],
          ]}
        />
        <View style={[s.infoBox, !better && !shortRecord && { backgroundColor: '#3A2A2F' }]}>
          <Text style={s.bodyStrong}>{shortRecord ? t.verdictShort : better ? t.verdictBetter : t.verdictWorse}</Text>
        </View>
      </Card>

      <Card>
        <Text style={s.h3}>{t.whyTitle}</Text>
        <Eyebrow color={C.muted}>{t.whyExperts.toUpperCase()}</Eyebrow>
        {topExperts.map((e) => (
          <View key={e.id} style={{ gap: 4 }}>
            <View style={s.row}>
              <Text style={[s.bodyStrong, { flexShrink: 1 }]}>{expertName(t, e)}</Text>
              <Text style={[s.small, { color: e.position ? C.good : C.bad, fontWeight: '700' }]}>
                {e.position ? '▲ ' + t.votesIn : '▼ ' + t.votesOut} · {pct(e.weight, 0)}
              </Text>
            </View>
            <View style={{ height: 6, backgroundColor: C.sunk, borderRadius: 4, overflow: 'hidden' }}>
              <View style={{ width: `${Math.round(e.weight * 100)}%`, height: '100%', backgroundColor: C.gold, borderRadius: 4 }} />
            </View>
            <Text style={s.note}>{expertText(t, e)}</Text>
          </View>
        ))}
        <Text style={s.note}>{t.whyExpertsNote}</Text>

        <View style={{ height: 1, backgroundColor: C.line, marginVertical: 2 }} />
        <Eyebrow color={C.muted}>{t.mlTitle.toUpperCase()}</Eyebrow>
        <Text style={s.bodyStrong}>{fill(t.mlChance, { p: pct(a.learner.probability, 0) })}</Text>
        <Text style={s.small}>{t.mlFactors}</Text>
        {factors.map((f) => (
          <View key={f.feature} style={s.row}>
            <Text style={[s.small, { color: C.text, flexShrink: 1 }]}>{t.features[f.feature]}</Text>
            <Text style={[s.small, { color: f.value >= 0 ? C.good : C.bad, fontWeight: '700' }]}>{f.value >= 0 ? '▲ ' + t.mlUp : '▼ ' + t.mlDown}</Text>
          </View>
        ))}
        <Text style={s.note}>{fill(t.mlAccuracy, { acc: pct(a.learner.accuracy, 1), base: pct(a.learner.baseRate, 1) })}</Text>
      </Card>
      </>)}

      <Card>
        <Text style={s.h3}>{isNew ? t.recentTitleNew : t.recentTitle}</Text>
        {!a.recent.length && <Text style={s.small}>{t.recentNone}</Text>}
        {a.recent.slice(0, 10).map((r) => (
          <View key={r.day} style={s.row}>
            <Badge action={r.action} t={t} />
            <Text style={s.small}>{day(r.day, M)} · {fill(t.at, { price: money(r.price, cur) })}</Text>
          </View>
        ))}
      </Card>

      <Button kind="ghost" label={fill(t.remove, { s: a.symbol })} onPress={() => onRemove(a.symbol)} />
      <Text style={s.note}>{t.shortDisclaimer}</Text>
    </View>
  );
}
