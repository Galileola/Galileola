// Line chart drawn with react-native-svg. Touch and drag (or hover with a
// mouse on the web) to read exact values at any date.
import React, { useRef, useState } from 'react';
import { View, Text, Platform, StyleSheet } from 'react-native';
import Svg, { Path, Rect, Line, Text as SvgText, Circle } from 'react-native-svg';
import { C } from '../ui';

const PAD = { top: 10, right: 56, bottom: 22, left: 8 };

const FONT = Platform.OS === 'web' ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : undefined;

const niceTicks = (min, max, log) => {
  if (log) {
    // 1-2-5 steps (…10, 20, 50, 100…), thinned to powers of ten if crowded.
    const lo = Math.floor(Math.log10(min)), hi = Math.ceil(Math.log10(max));
    const pick = (mults) => {
      const out = [];
      for (let e = lo; e <= hi; e++) mults.forEach((m) => { const v = m * Math.pow(10, e); if (v >= min && v <= max) out.push(v); });
      return out;
    };
    for (const mults of [[1, 2, 5], [1, 3], [1]]) {
      const out = pick(mults);
      if (out.length <= 5 && out.length >= 2) return out;
    }
    const out = pick([1]);
    return out.length >= 2 ? out.filter((_, i) => i % Math.ceil(out.length / 5) === 0) : [min, max];
  }
  const span = max - min || 1;
  const step = Math.pow(10, Math.floor(Math.log10(span / 3)));
  const unit = [1, 2, 2.5, 5, 10].map((m) => m * step).find((u) => span / u <= 4) || step * 10;
  const out = [];
  for (let v = Math.ceil(min / unit) * unit; v <= max + 1e-9; v += unit) out.push(v);
  return out;
};

// series: [{ key, label, color, values }]; days: x positions' dates.
// shade: optional 0/1 per point; markers: [{ i, type: 'buy'|'sell' }].
export default function Chart({ series, days, shade, markers = [], log, height = 190, formatY, formatX, tip, endLabel }) {
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const n = days.length;
  if (n < 2) return null;

  const all = series.flatMap((sr) => sr.values).filter((v) => Number.isFinite(v) && (!log || v > 0));
  let min = Math.min(...all), max = Math.max(...all);
  if (min === max) { min *= 0.95; max *= 1.05; }
  const w = Math.max(10, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const tx = (v) => (log ? Math.log(v) : v);
  const y = (v) => PAD.top + h - ((tx(v) - tx(min)) / (tx(max) - tx(min))) * h;
  const x = (i) => PAD.left + (i / (n - 1)) * w;
  const path = (vals) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');

  const pick = (px) => {
    const i = Math.round(((px - PAD.left) / w) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const domX = (e) => {
    const node = box.current;
    const rect = node && node.getBoundingClientRect ? node.getBoundingClientRect() : null;
    return rect ? e.nativeEvent.clientX - rect.left : e.nativeEvent.locationX;
  };
  const web = Platform.OS === 'web';
  const pointer = web
    ? { onPointerMove: (e) => pick(domX(e)), onPointerDown: (e) => pick(domX(e)), onPointerLeave: () => setHover(null) }
    : {
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => true,
      onResponderGrant: (e) => pick(e.nativeEvent.locationX),
      onResponderMove: (e) => pick(e.nativeEvent.locationX),
      onResponderRelease: () => setHover(null),
      onResponderTerminate: () => setHover(null),
    };

  const ticks = niceTicks(min, max, log);
  const bands = [];
  if (shade) {
    let s0 = null;
    shade.forEach((v, i) => {
      if (v && s0 === null) s0 = i;
      if ((!v || i === n - 1) && s0 !== null) { bands.push([s0, v ? i : i - 1]); s0 = null; }
    });
  }
  const years = [];
  let lastYear = null;
  days.forEach((d, i) => {
    const yr = new Date(d * 86400000).getUTCFullYear();
    if (yr !== lastYear) { if (lastYear !== null) years.push([i, yr]); lastYear = yr; }
  });
  const yearStep = Math.max(1, Math.ceil(years.length / Math.max(1, Math.floor(w / 46))));

  // End labels, nudged apart so they never overlap.
  const ends = series.map((sr) => ({ sr, y: y(sr.values[n - 1]) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;

  const hi = hover !== null ? hover : null;
  const tipLeft = hi !== null ? Math.min(Math.max(0, x(hi) - 80), Math.max(0, width - 170)) : 0;

  return (
    <View ref={box} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height, width: '100%' }} {...pointer}
      accessible aria-label={series.map((sr) => `${sr.label}: ${formatY(sr.values[n - 1])}`).join(', ')}>
      {width > 0 && (
        <Svg width={width} height={height} pointerEvents="none">
          {bands.map(([a, b], k) => (
            <Rect key={k} x={x(a)} y={PAD.top} width={Math.max(1.5, x(b) - x(a))} height={h} fill={C.inShade} />
          ))}
          {ticks.map((v, k) => (
            <React.Fragment key={k}>
              <Line x1={PAD.left} x2={PAD.left + w} y1={y(v)} y2={y(v)} stroke={C.grid} strokeWidth={1} />
              <SvgText x={PAD.left + w + 6} y={y(v) + 4} fill={C.muted} fontSize={10} fontFamily={FONT}>{formatY(v, true)}</SvgText>
            </React.Fragment>
          ))}
          {years.filter((_, k) => k % yearStep === 0).map(([i, yr]) => (
            <SvgText key={yr} x={x(i)} y={height - 6} fill={C.muted} fontSize={10} fontFamily={FONT} textAnchor="middle">{String(yr)}</SvgText>
          ))}
          {series.map((sr) => (
            <Path key={sr.key} d={path(sr.values)} stroke={sr.color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {markers.map((m, k) => {
            const px = x(m.i), py = y(series[0].values[m.i]);
            const up = m.type === 'buy';
            const d = up ? `M${px},${py + 4} l-5,9 l10,0 z` : `M${px},${py - 4} l-5,-9 l10,0 z`;
            return <Path key={k} d={d} fill={up ? '#3BC46A' : '#F07A6E'} stroke={C.card} strokeWidth={1.5} />;
          })}
          {endLabel && ends.map(({ sr, y: ly }) => (
            <SvgText key={sr.key} x={PAD.left + w + 6} y={ly + 4} fill={C.text} fontSize={11} fontWeight="700" fontFamily={FONT}>{endLabel(sr)}</SvgText>
          ))}
          {hi !== null && (
            <>
              <Line x1={x(hi)} x2={x(hi)} y1={PAD.top} y2={PAD.top + h} stroke={C.soft} strokeWidth={1} strokeDasharray="3,3" />
              {series.map((sr) => <Circle key={sr.key} cx={x(hi)} cy={y(sr.values[hi])} r={4.5} fill={sr.color} stroke={C.card} strokeWidth={2} />)}
            </>
          )}
        </Svg>
      )}
      {hi !== null && (
        <View pointerEvents="none" style={[st.tip, { left: tipLeft }]}>
          <Text style={st.tipHead}>{formatX(days[hi])}</Text>
          {series.map((sr) => (
            <View key={sr.key} style={st.tipRow}>
              <View style={[st.swatch, { backgroundColor: sr.color }]} />
              <Text style={st.tipText}>{sr.label}: {formatY(sr.values[hi])}</Text>
            </View>
          ))}
          {tip ? <Text style={st.tipText}>{tip(hi)}</Text> : null}
        </View>
      )}
    </View>
  );
}

export const Legend = ({ items }) => (
  <View style={st.legend}>
    {items.map((it) => (
      <View key={it.label} style={st.legendItem}>
        {it.shade ? <View style={[st.shadeKey]} /> : <View style={[st.lineKey, { backgroundColor: it.color }]} />}
        <Text style={st.legendText}>{it.label}</Text>
      </View>
    ))}
  </View>
);

const st = StyleSheet.create({
  tip: { position: 'absolute', top: 2, width: 170, backgroundColor: '#0B1220', borderColor: C.line, borderWidth: 1, borderRadius: 9, padding: 8, gap: 3 },
  tipHead: { color: C.text, fontWeight: '800', fontSize: 12 },
  tipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tipText: { color: C.soft, fontSize: 12 },
  swatch: { width: 10, height: 3, borderRadius: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  lineKey: { width: 16, height: 3, borderRadius: 2 },
  shadeKey: { width: 14, height: 12, borderRadius: 3, backgroundColor: 'rgba(134,212,174,0.35)' },
  legendText: { color: C.soft, fontSize: 12 },
});
