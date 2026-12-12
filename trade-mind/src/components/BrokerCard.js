// Stock page: this stock in the connected Trading 212 account, and the order
// form. Every order goes through two steps, fill in and then review; only the
// "Send" button on the review step sends anything.
import React, { useState } from 'react';
import { View, Text, TextInput } from 'react-native';
import { C, Card, Button, Eyebrow, Row, EnvTag, s } from '../ui';
import { money, fill } from '../lib/format';
import { brokerErrorText } from '../lib/labels';
import { convert, sizeBuy, parseQty, qtyText, roundPrice, positionOf, ordersOf, sideOf, hasStopLoss } from '../broker/match';

const EPS = 1e-6;

function Pending({ o, cur, T, onCancel }) {
  const side = sideOf(o);
  const price = o.stopPrice || o.limitPrice;
  return (
    <View style={s.row}>
      <Text style={[s.small, { color: C.text, flexShrink: 1 }]}>
        <Text style={{ color: side === 'sell' ? C.bad : C.good, fontWeight: '800' }}>{side === 'sell' ? '▼ ' : '▲ '}{T.side[side]}</Text>
        {` ${T.type[o.type] || String(o.type || '').toLowerCase()} · ${qtyText(Math.abs(o.quantity))}`}
        {price ? ` ${fill(T.atPrice, { price: money(price, cur) })}` : ''}
        {o.status ? ` · ${o.status}` : ''}
      </Text>
      <Button small kind="ghost" label={T.cancel} onPress={() => onCancel(o.id)} />
    </View>
  );
}

export default function BrokerCard({ broker, a, state, t, onOpenSettings }) {
  const T = t.broker;
  const [mode, setMode] = useState(null); // 'buy' | 'sell' | 'stop'
  const [step, setStep] = useState('edit');
  const [qtyIn, setQtyIn] = useState('');
  const [stopIn, setStopIn] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);

  if (!broker.supported) return null;
  if (broker.status === 'off') {
    return (
      <Card>
        <Eyebrow>{T.title.toUpperCase()}</Eyebrow>
        <Text style={s.body}>{T.notConnected}</Text>
        <Button kind="secondary" label={T.openSettings} onPress={onOpenSettings} />
      </Card>
    );
  }

  const head = (
    <View style={s.row}>
      <Eyebrow>{T.title.toUpperCase()}</Eyebrow>
      <EnvTag env={broker.env} t={t} />
    </View>
  );
  if (!broker.index) {
    return (
      <Card>
        {head}
        <Text style={s.small}>{broker.error ? brokerErrorText(t, broker.error) : T.loadingList}</Text>
      </Card>
    );
  }
  const inst = broker.matchFor(a.symbol, a.currency);
  if (!inst) {
    return (
      <Card>
        {head}
        <Text style={s.small}>{fill(T.noMatch, { s: a.symbol })}</Text>
      </Card>
    );
  }

  const sig = a.signal;
  const cur = inst.currencyCode;
  const sum = broker.summary;
  const acc = sum ? sum.currency : cur;
  const pos = positionOf(broker.positions, inst.ticker);
  const pending = ordersOf(broker.orders, inst.ticker);
  const price = (pos && pos.currentPrice) || (a.live && a.live.price) || sig.price;
  const avail = pos ? Number(pos.quantityAvailableForTrading ?? pos.quantity) : 0;
  const toInst = (x) => convert(x, acc, cur, broker.rates);
  const toAcc = (x) => convert(x, cur, acc, broker.rates);
  const total = sum ? toInst(sum.totalValue) : NaN;
  const cash = sum ? toInst(sum.cash.availableToTrade) : NaN;
  const size = sizeBuy({ price, stop: sig.stop, total, cash, riskPct: state.riskPct, maxQty: inst.maxOpenQuantity });
  const live = broker.env === 'live';
  // An earlier order got no answer: nothing more is sent until the account has been checked.
  const blocked = !!broker.unsure;

  const open = (m) => {
    setMode(m);
    setStep('edit');
    setMsg(null);
    if (m === 'buy') setQtyIn(size.qty > 0 ? String(size.qty) : '');
    else setQtyIn(avail > 0 ? qtyText(avail) : '');
    setStopIn(m === 'stop' && sig.stop > 0 && sig.stop < price ? String(roundPrice(sig.stop)) : '');
  };
  const close = () => { setMode(null); setStep('edit'); };

  // The order as typed, with its problems.
  const typed = parseQty(qtyIn);
  let qty = typed;
  if (mode !== 'buy' && Number.isFinite(qty) && Math.abs(qty - avail) < 1e-4) qty = avail; // "sell all" without leftovers
  const stopPrice = parseQty(stopIn);
  const est = Number.isFinite(qty) ? qty * (mode === 'stop' ? stopPrice : price) : NaN;
  const estAcc = cur === acc ? est : toAcc(est);
  const problems = [];
  const warnings = [];
  if (mode) {
    if (!(qty > 0)) problems.push(T.badQty);
    if (mode !== 'buy' && qty > avail + EPS) problems.push(fill(T.overOwn, { q: qtyText(avail) }));
    if (mode === 'stop' && !(stopPrice > 0 && stopPrice < price)) problems.push(T.badStop);
    if (mode === 'buy' && Number.isFinite(estAcc) && sum && estAcc > sum.cash.availableToTrade) warnings.push(T.overCash);
    if (mode === 'buy' && (sig.action === 'sell' || sig.action === 'wait')) warnings.push(fill(T.against, { s: a.symbol, action: t.action[sig.action] }));
    if (mode === 'sell' && (sig.action === 'buy' || sig.action === 'hold')) warnings.push(fill(T.against, { s: a.symbol, action: t.action[sig.action] }));
  }
  // "$2,190" or, for an account in another currency, "$2,190 (≈ €2,020)".
  const vText = Number.isFinite(est) ? money(est, cur) + (cur !== acc && Number.isFinite(estAcc) ? ` (≈ ${money(estAcc, acc)})` : '') : '';
  const estText = vText ? fill(T.estimate, { v: vText }) : '';

  const send = async () => {
    if (sending || blocked || problems.length) return;
    setSending(true);
    const res = await broker.place({
      kind: mode === 'stop' ? 'stop' : 'market',
      symbol: a.symbol,
      instrument: inst,
      quantity: mode === 'buy' ? qty : -qty,
      stopPrice: mode === 'stop' ? roundPrice(stopPrice) : undefined,
    });
    setSending(false);
    if (res.ok) {
      const o = res.order || {};
      setMsg({ ok: true, text: fill(T.sent, { id: o.id ?? '—', status: o.status || '—' }) });
      close();
    } else if (res.error.maybeSent) {
      setMsg(null);
      close();
    } else {
      setMsg({ ok: false, text: brokerErrorText(t, res.error) });
      setStep('edit');
    }
  };

  const cancelOrder = async (id) => {
    const res = await broker.cancel(id);
    setMsg(res.ok ? { ok: true, text: T.cancelSent } : { ok: false, text: brokerErrorText(t, res.error) });
  };

  const check = async () => {
    setChecking(true);
    const res = await broker.refresh({ force: true });
    setChecking(false);
    if (res && res.ok) { broker.checked(); setMsg(null); }
    else setMsg({ ok: false, text: brokerErrorText(t, (res && res.error) || { code: 'unknown' }) });
  };

  return (
    <Card>
      {head}
      <Row label={T.instrument} value={`${inst.name || inst.shortName} · ${inst.ticker}`} />

      <Text style={s.h3}>{T.positionTitle}</Text>
      {pos ? (
        <>
          <Row label={T.own} value={qtyText(pos.quantity)} strong />
          <Row label={T.avgPrice} value={money(pos.averagePricePaid, cur)} />
          {pos.walletImpact ? (
            <>
              <Row label={T.value} value={money(pos.walletImpact.currentValue, pos.walletImpact.currency || acc)} />
              <Row label={T.profit} value={(pos.walletImpact.unrealizedProfitLoss >= 0 ? '▲ +' : '▼ ') + money(pos.walletImpact.unrealizedProfitLoss, pos.walletImpact.currency || acc)} />
            </>
          ) : null}
          {pos.quantity - avail > EPS ? <Text style={s.note}>{fill(T.reserved, { q: qtyText(pos.quantity - avail) })}</Text> : null}
        </>
      ) : <Text style={s.small}>{fill(T.noPosition, { s: a.symbol })}</Text>}

      {pending.length ? (
        <>
          <Text style={s.h3}>{T.pendingTitle}</Text>
          {pending.map((o) => <Pending key={o.id} o={o} cur={cur} T={T} onCancel={cancelOrder} />)}
        </>
      ) : null}

      {pos && avail > EPS && !hasStopLoss(pending) && sig.stop > 0 && sig.stop < price && mode !== 'stop' ? (
        <View style={[s.infoBox, { gap: 8 }]}>
          <Text style={s.small}>{fill(T.noStop, { price: money(sig.stop, cur) })}</Text>
          <Button small kind="secondary" label={T.setStop} onPress={() => open('stop')} disabled={blocked} />
        </View>
      ) : null}

      {!mode ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button style={{ flex: 1 }} kind={sig.action === 'buy' ? 'primary' : 'secondary'} label={'▲ ' + T.buy} onPress={() => open('buy')} disabled={blocked} />
          <Button style={{ flex: 1 }} kind={sig.action === 'sell' ? 'primary' : 'secondary'} label={'▼ ' + T.sell} onPress={() => open('sell')} disabled={blocked || !(avail > EPS)} />
        </View>
      ) : null}

      {mode && step === 'edit' ? (
        <View style={[s.infoBox, { backgroundColor: C.sunk, borderWidth: 1, borderColor: C.line, gap: 9 }]}>
          <Text style={s.h3}>{fill(T.ticket[mode], { s: a.symbol })}</Text>
          {mode === 'stop' ? (
            <>
              <Text style={s.small}>{T.stopLabel} ({cur})</Text>
              <TextInput value={stopIn} onChangeText={setStopIn} keyboardType="decimal-pad" inputMode="decimal" aria-label={T.stopLabel} style={s.input} />
            </>
          ) : null}
          <Text style={s.small}>{T.qtyLabel}</Text>
          <TextInput value={qtyIn} onChangeText={setQtyIn} keyboardType="decimal-pad" inputMode="decimal" aria-label={T.qtyLabel} style={s.input} />
          {mode === 'buy'
            ? <Text style={s.note}>{size.qty > 0 ? fill(T.sized[size.limit] || T.sized.risk, { q: size.qty, pct: `${state.riskPct}%`, stop: money(sig.stop, cur) }) : sum && !Number.isFinite(total) ? T.noRate : T.noCash}</Text>
            : <Text style={s.note}>{fill(T.sellAll, { q: qtyText(avail) })}</Text>}
          {estText ? <Text style={s.bodyStrong}>{estText}</Text> : null}
          {sum && mode === 'buy' ? <Text style={s.small}>{fill(T.cashLeft, { v: money(sum.cash.availableToTrade, acc) })}</Text> : null}
          {problems.map((p) => <Text key={p} style={[s.small, { color: C.bad }]}>{p}</Text>)}
          {warnings.map((w) => <Text key={w} style={[s.small, { color: C.gold }]}>{w}</Text>)}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button style={{ flex: 1 }} label={T.review} onPress={() => setStep('review')} disabled={problems.length > 0} />
            <Button style={{ flex: 1 }} kind="ghost" label={T.back} onPress={close} />
          </View>
        </View>
      ) : null}

      {mode && step === 'review' ? (
        <View style={[s.infoBox, { backgroundColor: live ? '#3A2A2F' : C.sunk, borderWidth: 2, borderColor: live ? C.bad : C.gold, gap: 9 }]}>
          <Eyebrow color={live ? C.bad : C.gold}>{T.confirmTitle.toUpperCase()}</Eyebrow>
          <Text style={[s.bodyStrong, { fontWeight: '700' }]}>
            {fill(T.confirm[mode], { q: qtyText(qty), name: inst.name || inst.shortName, ticker: inst.ticker, v: vText || '—', price: money(roundPrice(stopPrice), cur) })}
          </Text>
          <Text style={s.small}>{mode === 'stop' ? T.stopNote : T.marketNote}</Text>
          {warnings.map((w) => <Text key={w} style={[s.small, { color: C.gold }]}>{w}</Text>)}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Text style={s.bodyStrong}>{fill(T.account, { env: T.envLong[broker.env] })}</Text>
            <EnvTag env={broker.env} t={t} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button style={[{ flex: 1 }, live && { backgroundColor: C.bad }]} label={sending ? T.sending : live ? T.sendLive : T.send} onPress={send} disabled={sending || blocked} />
            <Button style={{ flex: 1 }} kind="ghost" label={T.back} onPress={() => setStep('edit')} disabled={sending} />
          </View>
        </View>
      ) : null}

      {msg ? <Text style={[s.small, { color: msg.ok ? C.good : C.bad }]}>{msg.ok ? '✓ ' : '! '}{msg.text}</Text> : null}
      {blocked ? (
        <View style={[s.infoBox, { backgroundColor: '#3A2A2F', gap: 8 }]}>
          <Text style={s.bodyStrong}>! {T.maybeSent}</Text>
          <Button small kind="secondary" label={checking ? T.checking : T.check} onPress={check} disabled={checking} />
        </View>
      ) : null}
      {broker.error && !msg ? <Text style={[s.small, { color: C.bad }]}>{brokerErrorText(t, broker.error)}</Text> : null}
      <Text style={s.note}>{T.footer}</Text>
    </Card>
  );
}
