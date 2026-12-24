// Firebase Storage upload gateway (free Spark plan — no Cloud Functions, no secrets).
// Security is enforced by storage.rules (owner-only folder, verified e-mail,
// image/video type + size allowlist, create-only). This module adds the same
// checks on the client for fast, friendly errors and builds collision-free paths.
import { getFirebaseApp } from './firebase/app';

const msg = (ar: string, en: string): string =>
  typeof document !== 'undefined' && document.documentElement?.lang === 'en' ? en : ar;

export class StorageUploadError extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
    this.name = 'StorageUploadError';
  }
}

export type StorageUploadContext =
  | 'productImage' | 'productVideo' | 'avatarImage' | 'receiptImage' | 'verificationImage';

const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const DOC_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VIDEO_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const MB = 1024 * 1024;

/** Folder (without uid) each context may write to — must match storage.rules. */
export const STORAGE_FOLDERS: Record<StorageUploadContext, string> = {
  productImage: 'teronk/products',
  productVideo: 'teronk/products',
  avatarImage: 'teronk/avatars',
  receiptImage: 'teronk/promotion-receipts',
  verificationImage: 'teronk/verifications',
};

export interface PreparedUpload { path: string; contentType: string }

/** Pure validation + path building. Throws StorageUploadError on any violation. */
export function prepareStorageUpload(
  file: { type: string; size: number },
  context: StorageUploadContext,
  uid: string,
  nonce: string,
): PreparedUpload {
  if (!uid || !/^[A-Za-z0-9_-]+$/.test(uid)) {
    throw new StorageUploadError(msg('يجب تسجيل الدخول قبل رفع الملفات', 'Please sign in before uploading files'));
  }
  if (!/^[a-z0-9-]{8,64}$/i.test(nonce)) {
    throw new StorageUploadError(msg('معرّف الرفع غير صالح', 'Invalid upload identifier'));
  }
  if (!file.size) {
    throw new StorageUploadError(msg('الملف فارغ', 'File is empty'));
  }
  const isVideo = context === 'productVideo';
  const isDoc = context === 'receiptImage' || context === 'verificationImage';
  let ext: string | undefined;
  if (isVideo) {
    ext = VIDEO_TYPES[file.type];
    if (!ext) {
      throw new StorageUploadError(msg('نوع الفيديو غير مدعوم. المسموح: MP4, WebM, MOV', 'Unsupported video type. Allowed: MP4, WebM, MOV'));
    }
    if (file.size > 50 * MB) {
      throw new StorageUploadError(msg('حجم الفيديو يتجاوز الحد المسموح (50MB)', 'Video size exceeds the 50MB limit'));
    }
  } else {
    ext = isDoc ? (DOC_TYPES.includes(file.type) ? IMAGE_TYPES[file.type] : undefined) : IMAGE_TYPES[file.type];
    if (!ext) {
      throw new StorageUploadError(isDoc
        ? msg('المستندات الحساسة تقبل JPEG أو PNG أو WebP فقط', 'Sensitive documents accept JPEG, PNG, or WebP only')
        : msg('نوع الصورة غير مدعوم. المسموح: JPEG, PNG, WebP, GIF', 'Unsupported image type. Allowed: JPEG, PNG, WebP, GIF'));
    }
    if (file.size > 5 * MB) {
      throw new StorageUploadError(msg('حجم الصورة يتجاوز الحد المسموح (5MB)', 'Image size exceeds the 5MB limit'));
    }
  }
  return { path: `${STORAGE_FOLDERS[context]}/${uid}/${nonce}.${ext}`, contentType: file.type };
}

/** Extracts the Storage object path (`teronk/...`) from a Firebase Storage download URL, or returns null. */
export function extractStorageObjectPath(url: unknown): string | null {
  if (typeof url !== 'string' || !url.startsWith('https://firebasestorage.googleapis.com/')) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() !== 'firebasestorage.googleapis.com') return null;
    const match = /^\/v0\/b\/[A-Za-z0-9._-]+\/o\/(.+)$/.exec(parsed.pathname);
    if (!match?.[1]) return null;
    const decoded = decodeURIComponent(match[1]);
    if (!decoded.startsWith('teronk/') || decoded.includes('..')) return null;
    return decoded;
  } catch {
    return null;
  }
}

/** Best-effort cleanup of orphaned Firebase Storage files by their download URLs. Never throws. */
export async function deleteStorageFilesByUrls(urls: Array<string | null | undefined>): Promise<void> {
  const paths = Array.from(new Set(urls.map(extractStorageObjectPath).filter((p): p is string => Boolean(p))));
  if (paths.length === 0) return;
  const app = getFirebaseApp();
  if (!app) return;
  try {
    const { getStorage, ref, deleteObject } = await import('firebase/storage');
    const storage = getStorage(app);
    await Promise.allSettled(paths.map((p) => deleteObject(ref(storage, p))));
  } catch {
    // Non-fatal: storage cleanup is best-effort.
  }
}

const newNonce = (): string =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

function getCloudinaryPublicConfig(): { cloudName: string; preset: string } | null {
  const cloudName = (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME ?? '').trim();
  const preset = (import.meta.env.VITE_CLOUDINARY_PUBLIC_PRESET ?? '').trim();
  if (!cloudName || !preset) return null;
  if (!/^[a-z0-9_-]+$/i.test(cloudName) || !/^[a-z0-9_-]+$/i.test(preset)) return null;
  return { cloudName, preset };
}

function uploadPublicMediaToCloudinary(
  file: File,
  resourceType: 'image' | 'video',
  cloudName: string,
  preset: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    form.append('upload_preset', preset);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        onProgress?.(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onerror = () => reject(new StorageUploadError(msg('تعذّر رفع الملف. حاول مرة أخرى.', 'File upload failed. Please try again.')));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new StorageUploadError(msg('تعذّر رفع الملف. تأكد من إعداد الـ preset في Cloudinary.', 'File upload failed. Please verify the Cloudinary upload preset.')));
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText) as { secure_url?: unknown };
        const url = typeof data.secure_url === 'string' ? data.secure_url : '';
        if (!url.startsWith(`https://res.cloudinary.com/${cloudName}/`)) {
          reject(new StorageUploadError(msg('رابط الملف المرتجع غير صالح', 'Returned media URL is invalid')));
          return;
        }
        onProgress?.(100);
        resolve(url);
      } catch {
        reject(new StorageUploadError(msg('تعذّر قراءة استجابة رفع الملف', 'Could not parse upload response')));
      }
    };
    xhr.send(form);
  });
}

/** Uploads to public Cloudinary preset (when configured on Spark) or Firebase Storage. */
export async function uploadToStorage(
  file: File,
  context: StorageUploadContext,
  uid: string | undefined,
  onProgress?: (pct: number) => void,
): Promise<string> {
  if (!uid) throw new StorageUploadError(msg('يجب تسجيل الدخول قبل رفع الملفات', 'Please sign in before uploading files'));
  const { path, contentType } = prepareStorageUpload(file, context, uid, newNonce());
  const isSensitiveDoc = context === 'receiptImage' || context === 'verificationImage';
  const cloudinaryPublic = getCloudinaryPublicConfig();
  if (cloudinaryPublic) {
    if (isSensitiveDoc) {
      throw new StorageUploadError(
        msg('رفع المستندات الحساسة غير متاح حاليًا على الخطة المجانية', 'Sensitive document uploads are not available on the free plan'),
      );
    }
    const resourceType = context === 'productVideo' ? 'video' : 'image';
    return uploadPublicMediaToCloudinary(file, resourceType, cloudinaryPublic.cloudName, cloudinaryPublic.preset, onProgress);
  }
  const app = getFirebaseApp();
  if (!app) throw new StorageUploadError(msg('الخدمة غير متاحة حاليًا', 'Service is currently unavailable'));
  const { getStorage, ref, uploadBytesResumable, getDownloadURL } = await import('firebase/storage');
  const task = uploadBytesResumable(ref(getStorage(app), path), file, {
    contentType,
    cacheControl: isSensitiveDoc ? 'private, no-store' : 'public, max-age=31536000, immutable',
  });
  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (s) => onProgress?.(Math.round((s.bytesTransferred / Math.max(s.totalBytes, 1)) * 100)),
      (err) => reject(new StorageUploadError(
        (err as { code?: string }).code === 'storage/unauthorized'
          ? msg('غير مصرّح بالرفع. تأكد من تفعيل بريدك الإلكتروني وتسجيل الدخول.', 'Upload unauthorized. Please verify your email and sign in.')
          : msg('تعذّر رفع الملف. حاول مرة أخرى.', 'File upload failed. Please try again.'),
        err,
      )),
      () => resolve(),
    );
  });
  return getDownloadURL(task.snapshot.ref);
}
