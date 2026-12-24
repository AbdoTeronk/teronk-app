// ============================================================
// Upload gateway — files go to Firebase Storage (free Spark plan).
// ============================================================
// No preset, API secret or signature is involved. Authorisation is
// enforced by storage.rules (owner-only folder, verified e-mail, type/size
// allowlist). Browser-side checks here are UX only; the rules are the real cap.
// (File name kept for import compatibility with existing call sites.)

import { uploadToStorage, StorageUploadError, STORAGE_FOLDERS, type StorageUploadContext } from './storage-upload';
import { getAuthInstance } from './firebase/app';

const IMAGE_MAX_SIZE_BYTES = 5 * 1024 * 1024;
const VIDEO_MAX_SIZE_BYTES = 50 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const ALLOWED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
const ALLOWED_VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov'];

export class CloudinaryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudinaryValidationError';
  }
}

export class CloudinaryUploadError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public cloudinaryError?: string,
  ) {
    super(message);
    this.name = 'CloudinaryUploadError';
  }
}

export function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw new CloudinaryValidationError('نوع الصورة غير مدعوم. المسموح: JPEG, PNG, WebP, GIF');
  }
  if (file.size > IMAGE_MAX_SIZE_BYTES) {
    throw new CloudinaryValidationError('حجم الصورة يتجاوز الحد المسموح (5MB)');
  }
  // UX validation only: MIME and extension can be spoofed. The signed
  // server policy restricts formats, but this browser-side size check is
  // not a hard security limit; see docs/archive/SECURITY_REMEDIATION_R13.md.
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_IMAGE_EXTENSIONS.includes(ext)) {
    throw new CloudinaryValidationError('امتداد الصورة غير مدعوم');
  }
}

export function validateVideoFile(file: File): void {
  if (!file.type.startsWith('video/')) {
    throw new CloudinaryValidationError('نوع الفيديو غير مدعوم');
  }
  if (file.size > VIDEO_MAX_SIZE_BYTES) {
    throw new CloudinaryValidationError('حجم الفيديو يتجاوز الحد المسموح (50MB)');
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_VIDEO_EXTENSIONS.includes(ext)) {
    throw new CloudinaryValidationError('امتداد الفيديو غير مدعوم. المسموح: MP4, WebM, MOV');
  }
}

// Upload limits (UX pre-checks; storage.rules enforces the same caps).

export const UPLOAD_LIMITS = {
  productImage: 5 * 1024 * 1024,
  productVideo: 50 * 1024 * 1024,
  avatarImage: 5 * 1024 * 1024,
  receiptImage: 5 * 1024 * 1024,
  verificationImage: 5 * 1024 * 1024,
  promoVideoBase: 50 * 1024 * 1024,
  promoVideoPremium: 50 * 1024 * 1024,
} as const;

export type UploadContext = keyof typeof UPLOAD_LIMITS;

// ============================================================
// Upload gateway — Firebase Storage (works on the free Spark plan).
// Name kept so existing call sites are unchanged; the `folder` argument is
// still validated against the signed-in user's own folder.
// ============================================================
export async function uploadToCloudinary(
  file: File,
  folder: string,
  context: UploadContext,
  resourceType: 'image' | 'video' = 'image',
  onProgress?: (pct: number) => void,
): Promise<string> {
  const authUid = getAuthInstance()?.currentUser?.uid;
  if (!authUid) throw new CloudinaryUploadError('يجب تسجيل الدخول قبل رفع الملفات');

  const videoContext = context === 'productVideo' || context === 'promoVideoBase' || context === 'promoVideoPremium';
  if (videoContext !== (resourceType === 'video')) {
    throw new CloudinaryUploadError('نوع الملف لا يتوافق مع سياق الرفع');
  }
  const storageContext: StorageUploadContext =
    context === 'promoVideoBase' || context === 'promoVideoPremium' ? 'productVideo' : context;
  if (folder !== `${STORAGE_FOLDERS[storageContext]}/${authUid}`) {
    throw new CloudinaryUploadError('مسار رفع الملفات غير مسموح لهذا الحساب');
  }
  try {
    return await uploadToStorage(file, storageContext, authUid, onProgress);
  } catch (error) {
    if (error instanceof StorageUploadError) {
      throw new CloudinaryValidationError(error.message);
    }
    throw error;
  }
}
