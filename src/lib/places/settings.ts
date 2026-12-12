// Location AI settings, kept only on this device.
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'life-archive.anthropic-key';
const HOMES = 'life-archive.places-lived';

export type PlaceSettings = { apiKey: string; homes: string };

export async function loadPlaceSettings(): Promise<PlaceSettings> {
  const [apiKey, homes] = await Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(HOMES)]);
  return { apiKey: apiKey ?? '', homes: homes ?? '' };
}

export async function savePlaceSettings(s: PlaceSettings): Promise<void> {
  await Promise.all([
    s.apiKey.trim() ? AsyncStorage.setItem(KEY, s.apiKey.trim()) : AsyncStorage.removeItem(KEY),
    AsyncStorage.setItem(HOMES, s.homes.trim()),
  ]);
}
