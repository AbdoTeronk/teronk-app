import { useEffect, useState } from 'react';
import { FileText, Loader2, ShieldAlert } from 'lucide-react';
import { getSensitiveCloudinaryReadUrlRemote } from '../lib/firebase/functions/admin';
import { FREE_TIER_MODE } from '../lib/free-tier-flags';
import { isSafeMediaUrl } from '../lib/url-safety';

type Props = {
  kind: 'verification' | 'promotion';
  documentId: string;
  field: 'idImageUrl' | 'idBackUrl' | 'selfieUrl' | 'paymentProofUrl';
  label: string;
  /** Spark (FREE_TIER_MODE) only: Firebase Storage URL already authorized by owner/admin Firestore rules. */
  directUrl?: string;
  className?: string;
};

/**
 * Spark (FREE_TIER_MODE) guard: only accepts HTTPS Firebase Storage download URLs
 * inside the expected private folder (`teronk/verifications/` or `teronk/promotion-receipts/`),
 * pinned to the app's configured storage bucket via `isSafeMediaUrl`.
 */
export function isSparkSensitiveStorageUrl(u: unknown, kind: 'verification' | 'promotion'): u is string {
  if (!isSafeMediaUrl(u)) return false;
  try {
    const parsed = new URL(u);
    if (parsed.hostname.toLowerCase() !== 'firebasestorage.googleapis.com') return false;
    const expectedFolder = kind === 'verification' ? 'verifications' : 'promotion-receipts';
    const marker = `/o/teronk%2F${expectedFolder}%2F`;
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return false;
    // Must include `<uid>%2F<file>` after the folder marker.
    const rest = parsed.pathname.slice(idx + marker.length);
    return /^[A-Za-z0-9_-]+%2F[A-Za-z0-9._-]+$/.test(rest);
  } catch {
    return false;
  }
}

/** Sensitive documents are never rendered from unvalidated URLs; on Blaze they use short-lived signed URLs. */
export function SensitiveAssetPreview({ kind, documentId, field, label, directUrl, className = '' }: Props) {
  const [url, setUrl] = useState('');
  const [format, setFormat] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let active = true;
    if (FREE_TIER_MODE) {
      if (isSparkSensitiveStorageUrl(directUrl, kind)) {
        setUrl(directUrl);
        setFormat(directUrl.toLowerCase().includes('.pdf?') ? 'pdf' : 'image');
        setState('ready');
      } else {
        setUrl('');
        setFormat('');
        setState('error');
      }
      return () => { active = false; };
    }

    setState('loading'); setUrl('');
    getSensitiveCloudinaryReadUrlRemote({ kind, documentId, field })
      .then((result) => {
        if (!active) return;
        setUrl(result.url); setFormat(result.format); setState('ready');
      })
      .catch(() => { if (active) setState('error'); });
    return () => { active = false; };
  }, [kind, documentId, field, directUrl]);

  if (state === 'loading') return <div className={`flex items-center justify-center gap-2 text-xs text-outline ${className}`}><Loader2 className="w-4 h-4 animate-spin" /> جاري تأمين العرض…</div>;
  if (state === 'error' || !url) return <div className={`flex items-center justify-center gap-2 text-xs text-outline ${className}`}><ShieldAlert className="w-4 h-4" /> العرض الخاص غير متاح حاليًا</div>;
  if (format === 'pdf') return (
    <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={`flex items-center justify-center gap-2 text-xs text-primary underline ${className}`} aria-label={label}>
      <FileText className="w-5 h-5" /> PDF — {label}
    </a>
  );
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={`block ${className}`} aria-label={label}>
      <img src={url} alt={label} className="w-full h-full object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
    </a>
  );
}
