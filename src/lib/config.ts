export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';
export const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';

/**
 * drive.file is a non-sensitive scope: the app can only see files it created or that you open with it.
 * That is all it needs, because every entry and media file lives in folders the app creates.
 */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export const ARCHIVE_FOLDER_NAME = 'Life Archive';
export const MANIFEST_FILE_NAME = 'manifest.json';
export const ENTRY_FILE_NAME = 'entry.json';
