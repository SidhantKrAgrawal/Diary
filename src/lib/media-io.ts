// Native file input and output for uploads and the local media cache.
import { fetch as expoFetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';

/** A local file to upload: a file URI on phones, or a Blob/File in the browser. */
export type UploadSource = { uri: string; blob?: Blob };

export async function putBytes(
  url: string,
  source: UploadSource,
  mimeType: string,
  token: string
): Promise<{ status: number; body: string }> {
  const file = new File(source.uri);
  const res = await expoFetch(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType },
    body: file,
  });
  return { status: res.status, body: await res.text() };
}

const cacheDir = new Directory(Paths.cache, 'drive-media');

/** Downloads a Drive file once into the app cache and returns its local URI. */
export async function cachedMediaUri(fileId: string, url: string, token: string): Promise<string> {
  if (!cacheDir.exists) cacheDir.create({ intermediates: true });
  const target = new File(cacheDir, fileId);
  if (target.exists && (target.size ?? 0) > 0) return target.uri;
  const task = File.createDownloadTask(url, target, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const file = await task.downloadAsync();
  if (!file) throw new Error('Download was cancelled.');
  return file.uri;
}

/** Downloads an authorised URL into the cache so it can be uploaded to Drive. */
export async function downloadForUpload(url: string, token: string, name: string): Promise<UploadSource> {
  if (!cacheDir.exists) cacheDir.create({ intermediates: true });
  const target = new File(cacheDir, `upload-${Date.now()}-${name.replace(/[^\w.-]/g, '_')}`);
  const task = File.createDownloadTask(url, target, { headers: { Authorization: `Bearer ${token}` } });
  const file = await task.downloadAsync();
  if (!file) throw new Error('Download was cancelled.');
  return { uri: file.uri };
}
