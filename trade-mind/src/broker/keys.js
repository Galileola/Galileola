// Where the Trading 212 API key and secret are kept: the phone's secure storage
// (iOS Keychain / Android Keystore), readable only while the phone is unlocked
// and never copied to backups or other devices. They are never put in the
// app's normal saved state, never logged, and only sent to trading212.com.
//
// The web version has no safe place for them, so it can't connect. A test
// build (EXPO_PUBLIC_T212_TEST_URL set) talks to a local mock server instead
// and keeps made-up keys in the browser tab's session storage.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export const TEST_URL = process.env.EXPO_PUBLIC_T212_TEST_URL || '';
export const brokerSupported = Platform.OS !== 'web' || !!TEST_URL;

const NAME = 'trade-mind.t212';
const valid = (c) => c && typeof c.key === 'string' && typeof c.secret === 'string' && c.key && c.secret && (c.env === 'demo' || c.env === 'live');

export async function loadCreds() {
  try {
    let raw = null;
    if (Platform.OS === 'web') raw = TEST_URL ? window.sessionStorage.getItem(NAME) : null;
    else raw = await SecureStore.getItemAsync(NAME);
    const c = raw ? JSON.parse(raw) : null;
    return valid(c) ? c : null;
  } catch (e) {
    return null;
  }
}

export async function saveCreds({ env, key, secret }) {
  const raw = JSON.stringify({ env, key: key.trim(), secret: secret.trim() });
  if (Platform.OS === 'web') {
    if (!TEST_URL) throw new Error('unsupported');
    window.sessionStorage.setItem(NAME, raw);
    return;
  }
  await SecureStore.setItemAsync(NAME, raw, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function clearCreds() {
  try {
    if (Platform.OS === 'web') { if (TEST_URL) window.sessionStorage.removeItem(NAME); return; }
    await SecureStore.deleteItemAsync(NAME);
  } catch (e) {}
}
