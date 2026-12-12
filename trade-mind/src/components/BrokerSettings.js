// Settings card: connect or disconnect a Trading 212 account.
import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';
import { C, Card, Button, Pill, EnvTag, s } from '../ui';
import { fill } from '../lib/format';
import { brokerErrorText } from '../lib/labels';

export default function BrokerSettings({ broker, t }) {
  const T = t.broker;
  const [env, setEnv] = useState('demo');
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  if (!broker.supported) {
    return (
      <Card>
        <Text style={s.h3}>{T.title}</Text>
        <Text style={s.body}>{T.webOnly}</Text>
      </Card>
    );
  }

  if (broker.status !== 'off') {
    const sum = broker.summary;
    return (
      <Card>
        <View style={s.row}>
          <Text style={s.h3}>{T.title}</Text>
          <EnvTag env={broker.env} t={t} />
        </View>
        <Text style={s.bodyStrong}>{T.envLong[broker.env]}</Text>
        {sum ? <Text style={s.small}>{fill(T.connected, { id: sum.id, cur: sum.currency })}</Text> : null}
        {broker.error ? <Text style={[s.small, { color: C.bad }]}>{brokerErrorText(t, broker.error)}</Text> : null}
        <Text style={s.note}>{T.keyNote}</Text>
        <Button kind="ghost" label={T.disconnect} onPress={() => { broker.disconnect(); setKey(''); setSecret(''); setAgree(false); }} />
      </Card>
    );
  }

  const ready = key.trim() && secret.trim() && (env === 'demo' || agree) && !busy;
  const connect = async () => {
    if (!ready) return;
    setBusy(true);
    setErr(null);
    const res = await broker.connect({ env, key, secret });
    setBusy(false);
    if (res.ok) { setKey(''); setSecret(''); } else setErr(res.error);
  };

  return (
    <Card>
      <Text style={s.h3}>{T.title}</Text>
      <Text style={s.body}>{T.intro}</Text>
      <View style={[s.infoBox, { gap: 4 }]}>
        <Text style={s.bodyStrong}>{T.stepsTitle}</Text>
        <Text style={s.small}>{T.steps}</Text>
      </View>

      <Text style={s.h3}>{T.envChoice}</Text>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {['demo', 'live'].map((k) => <Pill key={k} label={T.envLong[k]} active={env === k} onPress={() => { setEnv(k); setAgree(false); }} />)}
      </View>
      {env === 'live' ? (
        <View style={[s.infoBox, { backgroundColor: '#3A2A2F', gap: 8 }]}>
          <Text style={s.bodyStrong}>{T.liveWarn}</Text>
          <TouchableOpacity role="checkbox" aria-checked={agree} aria-label={T.liveAgree} onPress={() => setAgree(!agree)}
            style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 4 }}>
            <Text style={{ fontSize: 20, lineHeight: 22, color: agree ? C.gold : C.text }}>{agree ? '☑' : '☐'}</Text>
            <Text style={[s.bodyStrong, { flex: 1 }]}>{T.liveAgree}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <TextInput value={key} onChangeText={setKey} placeholder={T.keyLabel} placeholderTextColor="#7C8AA3" aria-label={T.keyLabel}
        autoCapitalize="none" autoCorrect={false} spellCheck={false} textContentType="none" autoComplete="off" style={s.input} />
      <TextInput value={secret} onChangeText={setSecret} placeholder={T.secretLabel} placeholderTextColor="#7C8AA3" aria-label={T.secretLabel}
        autoCapitalize="none" autoCorrect={false} spellCheck={false} secureTextEntry textContentType="none" autoComplete="off" style={s.input} />
      <Button label={busy ? T.checking : T.connect} onPress={connect} disabled={!ready} />
      {err ? <Text style={[s.small, { color: C.bad }]}>{brokerErrorText(t, err)}</Text> : null}
      <Text style={s.note}>{T.keyNote}</Text>
    </Card>
  );
}
