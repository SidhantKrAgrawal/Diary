// Phones: downloads a photo from Drive into the cache and shrinks it to a small JPEG for Gemini.
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

import { getAccessToken } from '../auth/google';
import { mediaUrl } from '../drive';
import { cachedMediaUri } from '../media-io';

const MAX_SIDE = 1024;

export async function smallJpegBase64(fileId: string): Promise<string | null> {
  try {
    const uri = await cachedMediaUri(fileId, mediaUrl(fileId), await getAccessToken());
    const out = await manipulateAsync(uri, [{ resize: { width: MAX_SIDE } }], {
      compress: 0.75,
      format: SaveFormat.JPEG,
      base64: true,
    });
    return out.base64 ?? null;
  } catch {
    return null;
  }
}
