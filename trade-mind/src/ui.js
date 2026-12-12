// Shared look: deep navy with gold, plus colours for signals.
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export const C = {
  bg: '#0E1726', card: '#172338', sunk: '#111B2C', line: '#2C3B55', lineSoft: '#24324A',
  gold: '#E6B96F', goldInk: '#182033', text: '#F3F6FB', soft: '#B3BFD1', muted: '#94A3BA',
  chip: '#22314A', good: '#86D4AE', bad: '#F2998F',
  // Chart series (validated for colour-blind separation on the card surface).
  ai: '#d28e05', hold: '#338ced', inShade: 'rgba(134,212,174,0.13)', grid: '#2A3850', price: '#C9D3E3',
};

export const ACTION = {
  buy: { bg: '#1D3B33', fg: '#8EE0B8', icon: '▲' },
  sell: { bg: '#43272D', fg: '#F6A49A', icon: '▼' },
  hold: { bg: '#3A3221', fg: '#EBC27F', icon: '●' },
  wait: { bg: '#243046', fg: '#B9C4D6', icon: '○' },
};

export const Card = ({ children, style }) => <View style={[s.card, style]}>{children}</View>;

export const Button = ({ label, onPress, kind = 'primary', small, disabled, style }) => (
  <TouchableOpacity role="button" aria-label={label} disabled={disabled} onPress={onPress}
    style={[s.button, kind === 'secondary' && s.secondary, kind === 'ghost' && s.ghost, small && s.smallBtn, disabled && s.disabled, style]}>
    <Text style={[s.buttonText, kind !== 'primary' && { color: C.text }, small && { fontSize: 14 }]}>{label}</Text>
  </TouchableOpacity>
);

export const Eyebrow = ({ children, color = C.gold }) => <Text style={[s.eyebrow, { color }]}>{children}</Text>;

export const Pill = ({ label, active, onPress }) => (
  <TouchableOpacity role="button" aria-label={label} aria-selected={!!active} onPress={onPress} style={[s.pill, active && s.pillActive]}>
    <Text style={[s.pillText, active && { color: C.goldInk }]}>{label}</Text>
  </TouchableOpacity>
);

export const Badge = ({ action, t, big }) => {
  const a = ACTION[action] || ACTION.wait;
  return (
    <View style={[s.badge, { backgroundColor: a.bg }, big && s.badgeBig]}>
      <Text style={[s.badgeText, { color: a.fg }, big && { fontSize: 20 }]}>{a.icon} {t.action[action]}</Text>
    </View>
  );
};

// Marks a signal that the news changed.
export const NewsTag = ({ t }) => (
  <View style={[s.badge, { backgroundColor: '#2B2F4F', borderWidth: 1, borderColor: '#6E78C9' }]}>
    <Text style={[s.badgeText, { color: '#C9CEF5', fontSize: 11 }]}>{t.newsTag}</Text>
  </View>
);

// Which Trading 212 account: always spelled out, never colour alone.
export const EnvTag = ({ env, t }) => {
  const live = env === 'live';
  return (
    <View style={[s.badge, { backgroundColor: live ? '#4A2228' : '#1F3442', borderWidth: 1, borderColor: live ? '#F2998F' : '#5FA8D3' }]}>
      <Text style={[s.badgeText, { color: live ? '#FFD2CC' : '#CFE8F7', fontSize: 11 }]}>{live ? '● ' : '○ '}{t.broker.envTag[live ? 'live' : 'demo']}</Text>
    </View>
  );
};

// Headline score as shapes and a sign, never colour alone: ▼▼ −2 … ▲▲ +2.
export const ScoreMark = ({ score }) => {
  const v = Math.round(score || 0);
  const icon = v >= 2 ? '▲▲' : v === 1 ? '▲' : v === 0 ? '●' : v === -1 ? '▼' : '▼▼';
  const color = v > 0 ? C.good : v < 0 ? C.bad : C.muted;
  return <Text style={{ color, fontWeight: '800', fontSize: 12, minWidth: 44 }}>{icon} {v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0'}</Text>;
};

export const Row = ({ label, value, strong }) => (
  <View style={s.row}>
    <Text style={[s.small, { flexShrink: 1 }]}>{label}</Text>
    <Text style={[s.small, { color: C.text, fontWeight: strong ? '800' : '600' }]}>{value}</Text>
  </View>
);

// Two-column comparison table (AI vs holding).
export const Compare = ({ head, rows }) => (
  <View style={s.table}>
    <View style={[s.trow, s.thead]}>
      <Text style={[s.tcell, s.tfirst, s.th]}>{head[0]}</Text>
      <Text style={[s.tcell, s.th]}>{head[1]}</Text>
      <Text style={[s.tcell, s.th]}>{head[2]}</Text>
    </View>
    {rows.map(([label, a, b, better], i) => (
      <View key={i} style={[s.trow, i % 2 === 1 && { backgroundColor: C.sunk }]}>
        <Text style={[s.tcell, s.tfirst, s.td]}>{label}</Text>
        <Text style={[s.tcell, s.td, better === 'a' && s.win]}>{a}</Text>
        <Text style={[s.tcell, s.td, better === 'b' && s.win]}>{b}</Text>
      </View>
    ))}
  </View>
);

export const s = StyleSheet.create({
  heading: { fontSize: 25, fontWeight: '800', color: '#FFFFFF' },
  title: { fontSize: 19, fontWeight: '700', color: '#FFFFFF', lineHeight: 26 },
  h3: { fontSize: 16, fontWeight: '700', color: C.text, lineHeight: 22 },
  body: { color: C.soft, fontSize: 15, lineHeight: 23 },
  bodyStrong: { color: C.text, fontSize: 15, lineHeight: 23 },
  small: { color: C.muted, fontSize: 13, lineHeight: 19 },
  note: { color: C.muted, fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  button: { backgroundColor: C.gold, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 16, alignItems: 'center' },
  secondary: { backgroundColor: C.chip, borderWidth: 1, borderColor: '#4A5973' },
  ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
  smallBtn: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10 },
  disabled: { opacity: 0.5 },
  buttonText: { color: C.goldInk, fontWeight: '800', fontSize: 15 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  pill: { paddingVertical: 7, paddingHorizontal: 10, borderRadius: 8, backgroundColor: C.chip },
  pillActive: { backgroundColor: C.gold },
  pillText: { color: '#E5EAF3', fontWeight: '700', fontSize: 13 },
  badge: { borderRadius: 8, paddingVertical: 5, paddingHorizontal: 9, alignSelf: 'flex-start' },
  badgeBig: { borderRadius: 11, paddingVertical: 8, paddingHorizontal: 14 },
  badgeText: { fontWeight: '900', fontSize: 13, letterSpacing: 0.8 },
  input: { backgroundColor: C.bg, borderWidth: 1, borderColor: '#4F5D76', borderRadius: 12, color: 'white', paddingVertical: 11, paddingHorizontal: 12, fontSize: 16 },
  infoBox: { backgroundColor: '#1F3442', borderRadius: 12, padding: 13, gap: 6 },
  table: { borderWidth: 1, borderColor: C.line, borderRadius: 12, overflow: 'hidden' },
  trow: { flexDirection: 'row', alignItems: 'center' },
  thead: { backgroundColor: C.sunk, borderBottomWidth: 1, borderBottomColor: C.line },
  tcell: { flex: 1, paddingVertical: 8, paddingHorizontal: 9, textAlign: 'right' },
  tfirst: { flex: 1.7, textAlign: 'left' },
  th: { color: C.muted, fontSize: 12, fontWeight: '800' },
  td: { color: C.text, fontSize: 13 },
  win: { color: C.gold, fontWeight: '800' },
});
