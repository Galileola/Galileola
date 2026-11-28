import React, { useEffect, useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { C, Card, Label, Hint, Button, Chip, Chips, Field, Note } from '../theme';
import { api, fileUrl, EFFECTS, LANGUAGES } from '../api';
import { pickProduct } from '../media';
import { ClientPicker, Checkbox } from '../components';

/**
 * Effect videos: a photo of a client's shop or product, and one spectacular
 * AI effect around it, made for Reels and TikTok. `from` is an earlier ad
 * whose photo is used again ({ id, photo }).
 */
export function EffectsScreen({ clients, from, onCreated }) {
  const [clientId, setClientId] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [source, setSource] = useState(from || null);
  const [effect, setEffect] = useState('flames');
  const [idea, setIdea] = useState('');
  const [product, setProduct] = useState('');
  const [shape, setShape] = useState('reel');
  const [duration, setDuration] = useState(5);
  const [sound, setSound] = useState(true);
  const [language, setLanguage] = useState('en');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setSource(from || null), [from?.id]);

  const pickClient = (id) => {
    setClientId(id);
    const c = clients.find((x) => x.id === id);
    if (c) {
      setLanguage(c.language || 'en');
      if (!product && c.about) setProduct(c.about.slice(0, 300));
    }
  };

  const pick = async (fromCamera) => {
    setError('');
    try {
      const p = await pickProduct(fromCamera);
      if (p) {
        setPhoto(p);
        setSource(null);
      }
    } catch (e) {
      setError(e.message);
    }
  };

  const make = async () => {
    setBusy(true);
    setError('');
    try {
      const job = await api.createEffect({
        clientId, effect, idea, product, shape, duration, sound, language, consent,
        ...(source ? { fromJob: source.id } : { photo: photo.dataUri }),
      });
      onCreated(job);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const chosen = EFFECTS.find((x) => x.id === effect);
  const preview = source ? fileUrl(source.photo) : photo?.uri;
  const ready = (photo || source) && consent && (effect !== 'custom' || idea.trim());

  return (
    <View>
      <Text style={s.h1}>Effect videos</Text>
      <Hint style={{ marginBottom: 16 }}>A photo of your client’s shop or product, with one spectacular AI effect around it: a scroll-stopping Reel with sound.</Hint>

      <Card>
        <Label>Photo of the shop or product</Label>
        {preview ? <Image source={{ uri: preview }} style={s.photo} resizeMode="contain" /> : null}
        <View style={s.row}>
          <Button small label={preview ? 'Take another' : 'Take photo'} onPress={() => pick(true)} style={s.rowButton} />
          <Button small kind="secondary" label="Choose from gallery" onPress={() => pick(false)} style={s.rowButton} />
        </View>
        <Hint style={{ marginBottom: 6 }}>The whole shop front or the product, sharp and well lit. A landscape photo is fine: the AI continues it above and below.</Hint>

        <Label>Effect</Label>
        <Chips>{EFFECTS.map((x) => <Chip key={x.id} label={x.label} active={effect === x.id} onPress={() => setEffect(x.id)} />)}</Chips>
        <Hint style={{ marginTop: -4, marginBottom: 12 }}>{chosen?.hint}</Hint>
        <Field
          label={effect === 'custom' ? 'Describe the effect' : 'Extra wishes (optional)'}
          value={idea}
          onChangeText={setIdea}
          multiline
          maxLength={400}
          placeholder={effect === 'custom' ? 'e.g. a giant wave of chocolate rolls down the street and stops right at the door' : 'e.g. make it night-time'}
        />

        <Label>Client</Label>
        <ClientPicker clients={clients} value={clientId} onChange={pickClient} />
        <Field label="What do they sell? (optional)" value={product} onChangeText={setProduct} maxLength={300} placeholder="e.g. frozen custard and steakburgers" />

        <Label>Shape</Label>
        <Chips>
          <Chip label="Reel 9:16" active={shape === 'reel'} onPress={() => setShape('reel')} />
          <Chip label="Square 1:1" active={shape === 'square'} onPress={() => setShape('square')} />
        </Chips>
        <Label>Length</Label>
        <Chips>
          <Chip label="5 seconds" active={duration === 5} onPress={() => setDuration(5)} />
          <Chip label="10 seconds" active={duration === 10} onPress={() => setDuration(10)} />
        </Chips>
        <Checkbox label="Sound effects" hint="Made by the AI to match the effect (no music)" checked={sound} onPress={() => setSound((v) => !v)} />
        <Label>Language of the post text</Label>
        <Chips>{LANGUAGES.map((x) => <Chip key={x.id} label={x.label} active={language === x.id} onPress={() => setLanguage(x.id)} />)}</Chips>

        <Checkbox
          label="This is my client’s own shop or product, and they agreed to this video"
          hint="Don’t make effect videos of other businesses."
          checked={consent}
          onPress={() => setConsent((v) => !v)}
        />
        {error ? <Note kind="bad">{error}</Note> : null}
        <Button label="Make effect video" onPress={make} busy={busy} disabled={!ready} style={{ marginTop: 12 }} />
        <Hint style={{ marginTop: 10 }}>Takes about 4–10 minutes. Uses fal.ai credit; 10 seconds costs about twice as much as 5.</Hint>
      </Card>
    </View>
  );
}

const s = StyleSheet.create({
  h1: { color: C.text, fontSize: 26, fontWeight: '900', marginTop: 6, marginBottom: 6 },
  photo: { width: '100%', height: 220, borderRadius: 12, backgroundColor: C.sunk, marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  rowButton: { flexGrow: 1 },
});
