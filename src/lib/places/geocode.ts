// Turns GPS coordinates into readable place names with OpenStreetMap's free Nominatim service.
// Its rules: at most one request a second, results cached, and credit to OpenStreetMap (shown on the Places screen).
import AsyncStorage from '@react-native-async-storage/async-storage';

const CACHE_PREFIX = 'life-archive.place-name:';
const GAP_MS = 1100;
let lastCall = 0;

type NominatimResult = {
  name?: string;
  address?: Record<string, string | undefined>;
  error?: string;
};

/** "KIIT University, Bhubaneswar, India" from Nominatim's answer. */
export function formatPlace(r: NominatimResult): string {
  const a = r.address ?? {};
  const specific =
    r.name || a.amenity || a.tourism || a.leisure || a.building || a.shop || a.university || a.road || '';
  const area = a.suburb || a.neighbourhood || a.quarter || '';
  const locality = a.city || a.town || a.village || a.municipality || a.county || a.state_district || '';
  const parts = [specific, area, locality, a.country].filter((p): p is string => !!p && !!p.trim());
  return parts.filter((p, i) => parts.indexOf(p) === i).join(', ');
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Returns a place name for the cell, from the cache or Nominatim; '' when none is found. Throws on network errors. */
export async function placeName(cell: string, lat: number, lng: number): Promise<string> {
  const cached = await AsyncStorage.getItem(CACHE_PREFIX + cell);
  if (cached !== null) return cached;
  const delay = lastCall + GAP_MS - Date.now();
  if (delay > 0) await wait(delay);
  lastCall = Date.now();
  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: String(lat),
    lon: String(lng),
    zoom: '18',
    'accept-language': 'en',
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`OpenStreetMap lookup failed (${res.status}).`);
  const name = formatPlace((await res.json()) as NominatimResult);
  await AsyncStorage.setItem(CACHE_PREFIX + cell, name);
  return name;
}
