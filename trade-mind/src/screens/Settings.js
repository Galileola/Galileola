import React, { useEffect, useState } from 'react';
import { View, Text, TextInput } from 'react-native';
import { C, Card, Button, Pill, Badge, s } from '../ui';
import CONTENT, { LANG_ORDER } from '../content';
import BrokerSettings from '../components/BrokerSettings';

export default function Settings({ lang, state, update, onResetList, broker }) {
  const t = lang.ui;
  const [account, setAccount] = useState(String(state.account));
  useEffect(() => setAccount(String(state.account)), [state.account]);
  const saveAccount = () => {
    const v = Math.round(Number(String(account).replace(/[^\d.]/g, '')));
    if (v > 0) update({ account: v });
    else setAccount(String(state.account));
  };

  return (
    <View style={{ gap: 14 }}>
      <Text style={s.heading}>{t.settingsTitle}</Text>

      <BrokerSettings broker={broker} t={t} />

      <Card>
        <Text style={s.h3}>{t.styleTitle}</Text>
        {['patient', 'balanced', 'active'].map((k) => (
          <View key={k} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row' }}><Pill label={t.styles[k][0]} active={state.style === k} onPress={() => update({ style: k })} /></View>
            <Text style={s.small}>{t.styles[k][1]}</Text>
          </View>
        ))}
      </Card>

      <Card>
        <Text style={s.h3}>{t.newsSettingTitle}</Text>
        {['adjust', 'show', 'off'].map((k) => (
          <View key={k} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row' }}><Pill label={t.newsModes[k][0]} active={(state.news || 'adjust') === k} onPress={() => update({ news: k })} /></View>
            <Text style={s.small}>{t.newsModes[k][1]}</Text>
          </View>
        ))}
      </Card>

      <Card>
        <Text style={s.h3}>{t.accountTitle}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={account} onChangeText={setAccount} onBlur={saveAccount} onSubmitEditing={saveAccount}
            keyboardType="numeric" inputMode="numeric" aria-label={t.accountTitle} style={[s.input, { flex: 1 }]} />
          <Button label="OK" onPress={saveAccount} />
        </View>
        <Text style={s.note}>{t.accountNote}</Text>

        <Text style={s.h3}>{t.riskTitle}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {[0.5, 1, 2].map((v) => <Pill key={v} label={`${v}%`} active={state.riskPct === v} onPress={() => update({ riskPct: v })} />)}
        </View>
        <Text style={s.note}>{t.riskNote}</Text>

        <Text style={s.h3}>{t.costTitle}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {[0, 0.1, 0.25].map((v) => <Pill key={v} label={`${v}%`} active={state.cost === v} onPress={() => update({ cost: v })} />)}
        </View>
        <Text style={s.note}>{t.costNote}</Text>
      </Card>

      <Card>
        <Text style={s.h3}>{t.langTitle}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {LANG_ORDER.map((code) => <Pill key={code} label={CONTENT[code].label} active={state.lang === code} onPress={() => update({ lang: code })} />)}
        </View>
      </Card>

      <Card>
        <Text style={s.h3}>{t.signalsHelpTitle}</Text>
        {['buy', 'sell', 'hold', 'wait'].map((k) => (
          <View key={k} style={{ gap: 5 }}>
            <Badge action={k} t={t} />
            <Text style={s.small}>{t.actionHelp[k]}</Text>
          </View>
        ))}
      </Card>

      <Card>
        <Text style={s.h3}>{t.dataTitle}</Text>
        <Text style={s.body}>{t.dataText}</Text>
      </Card>

      <Card style={{ borderColor: '#6B5A35' }}>
        <Text style={s.h3}>{t.disclaimerTitle}</Text>
        <Text style={s.body}>{t.disclaimer}</Text>
      </Card>

      <Button kind="ghost" label={t.resetList} onPress={onResetList} />
      <Text style={[s.note, { textAlign: 'center', color: C.muted }]}>TRADE MIND 1.2</Text>
    </View>
  );
}
