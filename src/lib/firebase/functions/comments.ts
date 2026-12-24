// ============================================================
//  firebase/functions/comments.ts — Comment / Q&A / Review callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: createCommentRemote, createAnswerRemote,
//  createQuestionRemote, createProductReviewRemote,
//  hideProductReviewRemote, hideCommentRemote,
//  createVendorReviewRemote.
//
//  V55: Added comprehensive error handling for CORS, network errors,
//  and retry logic for transient failures. The wrapper now:
//    - Detects CORS/preflight failures explicitly
//    - Retries on network errors with exponential backoff
//    - Provides localized error messages for Arabic/English UI
//    - Logs detailed diagnostics for debugging
// ============================================================

import { httpsCallable, FunctionsError } from 'firebase/functions';
import { getFunctionsInstance } from '../app';
import { createLogger } from '../../logger';

const log = createLogger('firebase:functions:comments');

// V55: Configuration for retry behavior
const RETRY_CONFIG = {
  maxRetries: 2,
  baseDelayMs: 1000,
  maxDelayMs: 5000,
} as const;

/**
 * V55: Delays for a given number of milliseconds. Used for retry backoff.
 */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Calculates exponential backoff delay with jitter.
 */
function getRetryDelay(attempt: number): number {
  const exponential = RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt);
  const capped = Math.min(exponential, RETRY_CONFIG.maxDelayMs);
  // Add ±20% jitter to avoid thundering herd
  const jitter = capped * (0.8 + Math.random() * 0.4);
  return Math.round(jitter);
}

/**
 * V55: Determines if an error is a network/CORS-related error that might
 * succeed on retry. These are typically transient issues caused by:
 *   - Network interruptions
 *   - CORS preflight failures (often temporary proxy/firewall issues)
 *   - DNS resolution failures
 *   - Server timeouts
 */
function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  
  const msg = err.message.toLowerCase();
  const isNetworkError = 
    msg.includes('cors') ||
    msg.includes('cross-origin') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('unable to complete request') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('load failed') ||
    msg.includes('connection refused') ||
    msg.includes('dns') ||
    // Chrome/Firefox specific CORS error patterns
    msg.includes('access-control') ||
    msg.includes('blocked by cors policy') ||
    // Safari specific
    msg.includes('cross-origin redirect') ||
    // Firebase Functions specific
    msg.includes('cloudfunction');
  
  return isNetworkError;
}

/**
 * V55: Enhanced error classifier that categorizes errors into types
 * for appropriate user-facing messages.
 */
function classifyError(err: unknown): { type: 'cors' | 'network' | 'permission' | 'rate-limit' | 'not-found' | 'invalid-arg' | 'auth' | 'server' | 'unknown'; original: Error } {
  if (!(err instanceof Error)) {
    return { type: 'unknown', original: new Error(String(err)) };
  }
  
  // Check for Firebase callable errors (client-side FunctionsError, codes are
  // 'functions/<code>' e.g. 'functions/permission-denied' — NOT the
  // UPPER_SNAKE_CASE gRPC status names used server-side in Cloud Functions).
  if (err instanceof FunctionsError) {
    switch (err.code) {
      case 'functions/unauthenticated': return { type: 'auth', original: err };
      case 'functions/permission-denied': return { type: 'permission', original: err };
      case 'functions/resource-exhausted': return { type: 'rate-limit', original: err };
      case 'functions/not-found': return { type: 'not-found', original: err };
      case 'functions/invalid-argument':
      case 'functions/failed-precondition':
      case 'functions/out-of-range': return { type: 'invalid-arg', original: err };
      default: return { type: 'server', original: err };
    }
  }
  
  // Network/CORS errors
  if (isRetryableNetworkError(err)) {
    const isCorsSpecific = 
      err.message.toLowerCase().includes('cors') ||
      err.message.toLowerCase().includes('cross-origin') ||
      err.message.toLowerCase().includes('access-control');
    return { type: isCorsSpecific ? 'cors' : 'network', original: err };
  }
  
  return { type: 'unknown', original: err };
}

/**
 * V55: Returns a user-friendly error message based on error classification.
 * Messages are in Arabic (primary) with English fallback context.
 */
function getUserFriendlyMessage(classification: { type: string }, functionName: string): string {
  switch (classification.type) {
    case 'cors':
      return 'خطأ في الاتصال بالسيرفر — قد يكون هناك مشكلة في إعدادات الشبكة أو جدار الحماية. حاول مرة أخرى.';
    case 'network':
      return 'لا يوجد اتصال بالإنترنت — تأكد من اتصالك ثم حاول مرة أخرى.';
    case 'auth':
      return 'جلسة تسجيل الدخول منتهية — يرجى تسجيل الدخول مرة أخرى.';
    case 'permission':
      return 'ليس لديك صلاحية لإتمام هذا الإجراء.';
    case 'rate-limit':
      return 'تم تجاوز الحد المسموح من المحاولات — انتقل قليلاً ثم حاول مرة أخرى.';
    case 'not-found':
      return 'المورد المطلوب غير موجود — قد تم حذفه.';
    case 'invalid-arg':
      return 'البيانات المدخلة غير صحيحة — تحقق منها ثم حاول مرة أخرى.';
    case 'server':
      return 'خطأ داخلي في السيرفر — نعمل على إصلاحه، حاول لاحقاً.';
    default:
      return `حدث خطأ أثناء استدعاء ${functionName} — حاول مرة أخرى.`;
  }
}

/**
 * V55: Wrapper for httpsCallable that provides:
 *   1. Automatic retry with exponential backoff for network/CORS errors
 *   2. Classified error types for better user messages
 *   3. Detailed logging for debugging
 *   4. Localized error messages (Arabic primary)
 */
async function callWithBetterErrors<TData, TResult>(
  functionName: string,
  data: TData,
): Promise<TResult> {
  const functions = getFunctionsInstance();
  if (!functions) {
    throw new Error('تعذّر تهيئة Firebase Functions — تأكد من اتصالك بالإنترنت');
  }

  let lastError: unknown;
  
  // V55: Retry loop for transient network errors
  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    try {
      const call = httpsCallable<TData, TResult>(functions, functionName);
      const res = await call(data);
      return res.data;
    } catch (err) {
      lastError = err;
      const classification = classifyError(err);
      
      // Log every attempt with full details
      log.error(`[${functionName}] Attempt ${attempt + 1}/${RETRY_CONFIG.maxRetries + 1} failed [${classification.type}]:`, 
        err instanceof Error ? err : undefined);
      
      // Only retry on network/CORS errors, not on logical errors
      if ((classification.type === 'cors' || classification.type === 'network') && attempt < RETRY_CONFIG.maxRetries) {
        const retryDelay = getRetryDelay(attempt);
        log.warn(`[${functionName}] Retrying in ${retryDelay}ms...`);
        await delay(retryDelay);
        continue;
      }
      
      // Non-retryable error or max retries exceeded — throw with user-friendly message
      const userMessage = getUserFriendlyMessage(classification, functionName);
      throw new Error(userMessage);
    }
  }
  
  // This should be unreachable, but TypeScript needs it
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export const createCommentRemote = async (
  productId: string,
  text: string,
): Promise<{ comment: { id: string; uid: string; name: string; avatar: string | null; text: string; date: string } }> => {
  return callWithBetterErrors('createComment', { productId, text });
};

export const createAnswerRemote = async (
  questionId: string,
  text: string,
): Promise<{ id: string }> => {
  return callWithBetterErrors('createAnswer', { questionId, text });
};

export const createQuestionRemote = async (
  title: string,
  body?: string,
  category?: string,
): Promise<{ id: string }> => {
  return callWithBetterErrors('createQuestion', { 
    title, 
    body: body ?? null, 
    category: category ?? 'general' 
  });
};

export const createProductReviewRemote = async (params: {
  productId: string;
  rating: number;
  comment: string;
  commentEn?: string;
}): Promise<{ id: string }> => {
  return callWithBetterErrors('createProductReview', params);
};

export const hideProductReviewRemote = async (params: { productId: string; reviewId: string; reason?: string }): Promise<{ hidden: boolean }> => {
  return callWithBetterErrors('hideProductReview', params);
};

export const hideCommentRemote = async (params: { productId: string; commentId: string; reason?: string }): Promise<{ hidden: boolean }> => {
  return callWithBetterErrors('hideComment', params);
};

// V56: product-owner reply + delete on their own product's comments.
export const replyToCommentRemote = async (params: {
  productId: string;
  commentId: string;
  text: string;
}): Promise<{ reply: { uid: string; text: string; date: string } }> => {
  return callWithBetterErrors('replyToComment', params);
};

export const ownerDeleteCommentRemote = async (params: { productId: string; commentId: string }): Promise<{ hidden: boolean }> => {
  return callWithBetterErrors('ownerDeleteComment', params);
};

export const createVendorReviewRemote = async (params: {
  vendorId: string;
  rating: number;
  comment: string;
}): Promise<{ id: string }> => {
  return callWithBetterErrors('createVendorReview', params);
};
