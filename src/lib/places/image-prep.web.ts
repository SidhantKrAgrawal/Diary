// Browser: loads a photo from Drive and shrinks it to a small JPEG for Gemini.
import { authedFetch, mediaUrl } from '../drive';

const MAX_SIDE = 1024;

export async function smallJpegBase64(fileId: string): Promise<string | null> {
  try {
    const blob = await (await authedFetch(mediaUrl(fileId))).blob();
    // Browsers cannot decode some formats (such as HEIC); those photos are skipped.
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
    return dataUrl.slice(dataUrl.indexOf(',') + 1) || null;
  } catch {
    return null;
  }
}
