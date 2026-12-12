// Browser file input and output for uploads and media display.

export type UploadSource = { uri: string; blob?: Blob };

export async function putBytes(
  url: string,
  source: UploadSource,
  mimeType: string,
  token: string
): Promise<{ status: number; body: string }> {
  const blob = source.blob ?? (await (await fetch(source.uri)).blob());
  const res = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType },
    body: blob,
  });
  return { status: res.status, body: await res.text() };
}

const objectUrls = new Map<string, Promise<string>>();

/** Fetches a Drive file with the access token and returns an object URL, kept for the session. */
export function cachedMediaUri(fileId: string, url: string, token: string): Promise<string> {
  let pending = objectUrls.get(fileId);
  if (!pending) {
    pending = fetch(url, { headers: { Authorization: `Bearer ${token}` } }).then(async (res) => {
      if (!res.ok) throw new Error(`Could not load media (${res.status}).`);
      return URL.createObjectURL(await res.blob());
    });
    pending.catch(() => objectUrls.delete(fileId));
    objectUrls.set(fileId, pending);
  }
  return pending;
}

/** Downloads an authorised URL into memory so it can be uploaded to Drive. */
export async function downloadForUpload(url: string, token: string, _name: string): Promise<UploadSource> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Could not download from Google Photos (${res.status}).`);
  const blob = await res.blob();
  return { uri: '', blob };
}
