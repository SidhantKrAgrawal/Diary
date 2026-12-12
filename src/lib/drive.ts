// Minimal Google Drive v3 client. Uses only the drive.file scope, so it sees just the files this app created.
import { getAccessToken, invalidateAccessToken } from './auth/google';
import { AuthRequiredError } from './auth/types';
import { putBytes, type UploadSource } from './media-io';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export class DriveError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

/** fetch() with the signed-in Google token, retrying once with a fresh token on 401. */
export async function authedFetch(url: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    await invalidateAccessToken(token);
    if (!retried) return authedFetch(url, init, true);
    throw new AuthRequiredError();
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = ((await res.json()) as { error?: { message?: string } }).error?.message ?? '';
    } catch {
      // Body was not JSON.
    }
    throw new DriveError(`Google Drive request failed (${res.status}) ${detail}`.trim(), res.status);
  }
  return res;
}

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export async function findChild(
  name: string,
  parentId: string | null,
  opts: { folder?: boolean } = {}
): Promise<string | null> {
  const clauses = [`name = ${quote(name)}`, 'trashed = false'];
  if (parentId) clauses.push(`${quote(parentId)} in parents`);
  if (opts.folder) clauses.push(`mimeType = '${FOLDER_MIME}'`);
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'files(id,createdTime)',
    orderBy: 'createdTime',
    pageSize: '10',
    spaces: 'drive',
  });
  const res = await authedFetch(`${API}/files?${params}`);
  const body = (await res.json()) as { files: { id: string }[] };
  return body.files[0]?.id ?? null;
}

export async function createFolder(name: string, parentId: string | null): Promise<string> {
  const res = await authedFetch(`${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: parentId ? [parentId] : undefined }),
  });
  return ((await res.json()) as { id: string }).id;
}

export async function ensureFolder(name: string, parentId: string | null): Promise<string> {
  return (await findChild(name, parentId, { folder: true })) ?? createFolder(name, parentId);
}

export async function readJson<T>(fileId: string): Promise<T> {
  const res = await authedFetch(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return (await res.json()) as T;
}

function multipartBody(meta: object, data: unknown) {
  const boundary = `life-archive-${Math.random().toString(36).slice(2)}`;
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data, null, 2)}\r\n` +
    `--${boundary}--`;
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

export async function createJson(name: string, parentId: string, data: unknown): Promise<string> {
  const { body, contentType } = multipartBody(
    { name, parents: [parentId], mimeType: 'application/json' },
    data
  );
  const res = await authedFetch(`${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
  return ((await res.json()) as { id: string }).id;
}

export async function updateJson(fileId: string, data: unknown): Promise<void> {
  const { body, contentType } = multipartBody({}, data);
  await authedFetch(
    `${UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id`,
    { method: 'PATCH', headers: { 'Content-Type': contentType }, body }
  );
}

/** Uploads a photo, video or recording with a resumable session, returning the new file id. */
export async function uploadFile(opts: {
  name: string;
  mimeType: string;
  parentId: string;
  source: UploadSource;
  createdTime?: string;
}): Promise<string> {
  const init = await authedFetch(`${UPLOAD_API}/files?uploadType=resumable&fields=id`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': opts.mimeType,
    },
    body: JSON.stringify({
      name: opts.name,
      parents: [opts.parentId],
      mimeType: opts.mimeType,
      createdTime: opts.createdTime,
    }),
  });
  const sessionUrl = init.headers.get('location');
  if (!sessionUrl) throw new DriveError('Google Drive did not return an upload address.', 0);
  const token = await getAccessToken();
  const result = await putBytes(sessionUrl, opts.source, opts.mimeType, token);
  if (result.status < 200 || result.status >= 300) {
    throw new DriveError(`Upload failed (${result.status}).`, result.status);
  }
  const id = (JSON.parse(result.body) as { id?: string }).id;
  if (!id) throw new DriveError('Upload finished without a file id.', result.status);
  return id;
}

/** Moves a file to the Drive bin (recoverable for 30 days), never a hard delete. */
export async function trashFile(fileId: string): Promise<void> {
  await authedFetch(`${API}/files/${encodeURIComponent(fileId)}?fields=id`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}

export function mediaUrl(fileId: string): string {
  return `${API}/files/${encodeURIComponent(fileId)}?alt=media`;
}

export type DriveItem = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  imageMediaMetadata?: {
    time?: string;
    location?: { latitude?: number; longitude?: number };
  };
  videoMediaMetadata?: { durationMillis?: string };
};

export const isFolder = (item: { mimeType: string }) => item.mimeType === FOLDER_MIME;

/** Lists everything directly inside a folder ('root' for My Drive), following every page. */
export async function listChildren(
  folderId: string,
  opts: { foldersOnly?: boolean } = {}
): Promise<DriveItem[]> {
  const clauses = [`${quote(folderId)} in parents`, 'trashed = false'];
  if (opts.foldersOnly) clauses.push(`mimeType = '${FOLDER_MIME}'`);
  const items: DriveItem[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: clauses.join(' and '),
      fields:
        'nextPageToken,files(id,name,mimeType,size,createdTime,imageMediaMetadata(time,location),videoMediaMetadata(durationMillis))',
      pageSize: '1000',
      orderBy: 'name',
      spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await authedFetch(`${API}/files?${params}`);
    const body = (await res.json()) as { files: DriveItem[]; nextPageToken?: string };
    items.push(...body.files);
    pageToken = body.nextPageToken;
  } while (pageToken);
  return items;
}

export async function getFolderName(folderId: string): Promise<string> {
  if (folderId === 'root') return 'My Drive';
  const res = await authedFetch(`${API}/files/${encodeURIComponent(folderId)}?fields=name`);
  return ((await res.json()) as { name: string }).name;
}

/**
 * Finds folders by name anywhere you can see them, including "Computers" (folders backed up by
 * Google Drive for desktop), which are not inside My Drive.
 */
export async function searchFolders(text: string): Promise<DriveItem[]> {
  const params = new URLSearchParams({
    q: `name contains ${quote(text)} and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id,name,mimeType)',
    pageSize: '50',
    orderBy: 'name',
  });
  const res = await authedFetch(`${API}/files?${params}`);
  return ((await res.json()) as { files: DriveItem[] }).files;
}
