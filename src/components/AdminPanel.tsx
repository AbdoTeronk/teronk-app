import type React from 'react';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useFocusTrap } from '../hooks/use-focus-trap';
import type { UserData } from '../types';
import {
  ShieldCheck, X, Trash2, MessageSquareOff, PackageX, Star,
  CheckCircle2, XCircle, Loader2, ImageOff, Flag,
  Activity, Users as UsersIcon, RefreshCw, AlertTriangle,
} from 'lucide-react';
import type { Product, VendorVerification, Comment, ProductReport, PromotionRequest } from '../types';
import { getPendingVerifications, reviewVerification } from '../lib/vendor-service';
import { dataService } from '../lib/data-service';
// V21 Phase 38 — admin callable wrappers + system-health probe + risk
// score helpers. `refreshRiskScoreRemote` is the one admin action that
// still has NO free-tier fallback (see free-tier-flags.ts) — everything
// else moderation-related now goes through dataService's direct-write
// fallbacks instead of these Cloud-Function-only wrappers.
import {
  refreshRiskScoreRemote,
  fetchSystemHealth,
  getRiskScoreBadge,
  riskScoreBadgeClass,
  type SystemHealthSnapshot,
} from '../lib/admin-callables';
import { FREE_TIER_UNAVAILABLE } from '../lib/free-tier-flags';

import { createLogger } from '../lib/logger';
import { safeMediaUrl, SAFE_MEDIA_FALLBACK_SVG } from '../lib/url-safety';
import { SensitiveAssetPreview } from './SensitiveAssetPreview';
const log = createLogger('AdminPanel');

const REPORT_REASON_LABELS: Record<string, { ar: string; en: string }> = {
  spam: { ar: 'محتوى مزعج / مكرر', en: 'Spam / duplicate' },
  fraud: { ar: 'احتيال أو نصب', en: 'Fraud or scam' },
  inappropriate: { ar: 'محتوى غير لائق', en: 'Inappropriate content' },
  wrong_info: { ar: 'معلومات غير صحيحة', en: 'Wrong info' },
  sold_elsewhere: { ar: 'تم بيعه بالفعل', en: 'Already sold' },
  other: { ar: 'سبب آخر', en: 'Other' },
};

interface AdminPanelProps {
  lang: 'ar' | 'en';
  products: Product[];
  onClose: () => void;
  onProductsChanged: (products: Product[]) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  currentUser?: UserData;
}

type Tab = 'verifications' | 'comments' | 'products' | 'moderation' | 'users' | 'promotions' | 'reports';

type AdminActionModalState =
  | { kind: 'rejectModeration'; productId: string }
  | { kind: 'rejectVerification'; userId: string }
  | { kind: 'rejectPromotion'; requestId: string }
  | { kind: 'hideComment'; productId: string; commentId: string }
  | { kind: 'deleteProduct'; productId: string }
  | { kind: 'deleteReportedProduct'; report: ProductReport }
  | null;

function TabButton({ active, onClick, icon, label, count }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; count?: number }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all shrink-0 ${
        active ? 'bg-error text-white shadow-md' : 'bg-surface-container-lowest text-on-surface-variant border border-outline-variant hover:bg-surface-container-low'
      }`}
    >
      {icon}
      {label}
      {typeof count === 'number' && count > 0 && (
        <span className={`text-3xs px-1.5 py-0.5 rounded-full font-semibold ${active ? 'bg-white/25 text-white' : 'bg-error/10 text-error'}`}>
          {count}
        </span>
      )}
    </button>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="py-12 text-center text-outline text-xs font-medium">
      {text}
    </div>
  );
}

/**
 * V21 Phase 38 — System Health widget. Renders a compact status row at
 * the top of the admin panel. If `VITE_HEALTH_CHECK_URL` isn't set, the
 * widget shows a "not configured" placeholder with operator instructions
 * rather than a misleading "down" badge.
 */
function SystemHealthWidget({
  isRtl,
  snapshot,
  loading,
  onRefresh,
}: {
  isRtl: boolean;
  snapshot: SystemHealthSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const notConfigured = snapshot?.error === 'NOT_CONFIGURED';
  const apiUp = snapshot?.apiStatus === 'up';
  const apiDown = snapshot?.apiStatus === 'down';

  return (
    <div className="bg-surface-container-lowest border border-outline-variant rounded-xl px-3 py-2 flex items-center gap-3 text-xs">
      <Activity className={`w-4 h-4 shrink-0 ${apiUp ? 'text-primary' : apiDown ? 'text-error' : 'text-outline'}`} aria-hidden="true" />
      <span className="font-bold text-on-surface-variant">{isRtl ? 'صحة النظام:' : 'System Health:'}</span>
      {loading && !snapshot ? (
        <span className="text-outline">{isRtl ? 'جاري الفحص...' : 'Probing...'}</span>
      ) : notConfigured ? (
        <span className="text-outline" dir={isRtl ? 'rtl' : 'ltr'}>
          {isRtl ? 'عنوان فحص الصحة غير مُعد — اضبط VITE_HEALTH_CHECK_URL.' : 'Health check URL not configured — set VITE_HEALTH_CHECK_URL.'}
        </span>
      ) : (
        <>
          <span className={`font-bold ${apiUp ? 'text-primary-dark' : apiDown ? 'text-error' : 'text-outline'}`}>
            {isRtl ? 'حالة الـ API:' : 'API:'} {apiUp ? (isRtl ? 'يعمل' : 'up') : apiDown ? (isRtl ? 'متوقف' : 'down') : (isRtl ? 'غير معروف' : 'unknown')}
          </span>
          {snapshot?.region && (
            <span className="text-outline">{isRtl ? 'المنطقة:' : 'Region:'} {snapshot.region}</span>
          )}
          {snapshot?.version && (
            <span className="text-outline font-mono">v{snapshot.version}</span>
          )}
          {snapshot?.error && snapshot.error !== 'NOT_CONFIGURED' && (
            <span className="text-error font-mono truncate" title={snapshot.error}>{snapshot.error}</span>
          )}
        </>
      )}
      <button
        type="button"
        onClick={onRefresh}
        disabled={loading}
        className="ms-auto shrink-0 w-7 h-7 rounded-md bg-surface-container-low hover:bg-surface-container text-outline flex items-center justify-center transition-colors disabled:opacity-50"
        aria-label={isRtl ? 'إعادة فحص الصحة' : 'Re-run health probe'}
        title={isRtl ? 'إعادة الفحص' : 'Re-probe'}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function AdminPanel({ lang, products, onClose, onProductsChanged, showToast, currentUser }: AdminPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true, onClose);
  const isRtl = lang === 'ar';
  // V20 RBAC: derive the caller's admin role. Used to hide tabs they don't
  // have permission for (e.g. moderator can't see verifications/promotions).
  // The server enforces the same matrix — this is purely UX so a moderator
  // never even sees an action that would 403 on click.
  const adminRole = currentUser?.adminRole;
  const [tab, setTab] = useState<Tab>(adminRole === 'moderator' ? 'reports' : 'verifications');

  // ── V21 Phase 38 — system-health widget (top of panel) ──────────────────
  // Reads VITE_HEALTH_CHECK_URL (typically a Firebase Hosting rewrite to
  // the `healthCheck` onRequest function). Shows "not configured" if unset.
  const [health, setHealth] = useState<SystemHealthSnapshot | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const refreshHealth = async () => {
    setHealthLoading(true);
    try {
      setHealth(await fetchSystemHealth());
    } finally {
      setHealthLoading(false);
    }
  };
  useEffect(() => { void refreshHealth(); }, []);

  // ── V21 Phase 38 — users tab with risk-score column ─────────────────────
  // Loads up to 200 users from /users (admin-only per firestore.rules).
  // The risk-score badge color reflects the V21 risk bands: green < 40,
  // yellow 40-69, red >= 70. The refresh button calls the bulk-rescore
  // path of `refreshRiskScore` (super_admin only — moderators see the
  // existing risk scores but can't trigger a rescore).
  interface AdminUserRow {
    uid: string;
    name?: string;
    email?: string;
    riskScore?: number | null;
    riskLevel?: 'low' | 'medium' | 'high' | null;
    riskScoredAt?: { toDate: () => Date } | number | null;
    createdAt?: { toDate: () => Date } | number | null;
  }
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      // Use the same `createdAt` index the marketplace query uses; this
      // returns the newest 200 users — enough for active moderation
      // without an unbounded scan.
      const rows = await dataService.getAdminRecentUsers<Omit<AdminUserRow, 'uid'>>();
      setUsers(rows);
    } catch (err) {
      log.error('Failed to load users:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر تحميل قائمة المستخدمين' : 'Could not load users', 'error');
    } finally {
      setLoadingUsers(false);
    }
  }, [isRtl, showToast]);

  useEffect(() => { void loadUsers(); }, [loadUsers]);

  const handleRefreshUserRisk = async (uid: string) => {
    // FREE_TIER_MODE: refreshRiskScore has no direct-write fallback (see
    // free-tier-flags.ts — it runs real server-side fraud computation
    // that a client can't be trusted to self-report) and the Cloud
    // Function it needs isn't deployed on Spark. The button itself is
    // disabled+explained below when this flag is set; this guard is a
    // second line of defense against a stale render, so it never sends
    // a doomed request and shows an honest "not available yet" message
    // instead of the old generic "requires super_admin" one, which was
    // wrong — the real reason is always "not deployed on Spark", never
    // the caller's own permissions.
    if (FREE_TIER_UNAVAILABLE.riskScoreRefresh) {
      showToast(
        isRtl
          ? 'إعادة حساب درجة المخاطر تحتاج ترقية Firebase لخطة Blaze — غير متاحة حاليًا'
          : 'Recalculating risk score needs a Firebase Blaze upgrade — not available yet',
        'info',
      );
      return;
    }
    setBusyUserId(uid);
    try {
      const res = await refreshRiskScoreRemote({ targetUid: uid });
      if (typeof res.riskScore === 'number') {
        setUsers((prev) => prev.map((u) => u.uid === uid ? {
          ...u,
          riskScore: res.riskScore ?? null,
          riskLevel: res.riskLevel ?? null,
        } : u));
        showToast(
          isRtl
            ? `تم تحديث درجة المخاطر: ${res.riskScore} (${res.riskLevel})`
            : `Risk score updated: ${res.riskScore} (${res.riskLevel})`,
          'success',
        );
      } else {
        showToast(isRtl ? 'تم التحديث' : 'Refreshed', 'success');
      }
    } catch (err) {
      log.error('refreshRiskScore failed:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر تحديث الدرجة — تتطلب صلاحية super_admin' : 'Could not refresh — requires super_admin', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  // ── V21 Phase 38 — moderation queue (pending products) ──────────────────
  // `pendingModeration` + `handleModerationDecision` are declared below the
  // existing `allProducts` state so the filter sees the populated list.
  // (See the "BUG FIX" comment further down for why allProducts exists.)

  // BUG FIX: this panel used to only ever see `products` as passed down from
  // App.tsx, which — now that the marketplace is paginated — is only
  // whatever the regular browsing UI happened to have loaded (the newest 30
  // by default). An admin moderating comments/listings needs the FULL
  // catalog, not just what a shopper scrolled past. This pages through
  // every product independently of the marketplace's pagination state.
  const [allProducts, setAllProducts] = useState<Product[]>(products);
  const [loadingAllProducts, setLoadingAllProducts] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const loadAll = async () => {
      setLoadingAllProducts(true);
      try {
        let acc: Product[] = [];
        let cursor: Parameters<typeof dataService.getProducts>[0] = null;
        let hasMore = true;
        let guard = 0; // safety cap so a rules/data bug can't loop forever
        while (hasMore && guard < 300) {
          const page = await dataService.getProducts(cursor);
          acc = acc.concat(page.products);
          cursor = page.cursor;
          hasMore = page.hasMore;
          guard++;
        }
        if (!cancelled) setAllProducts(acc);
      } catch {
        // Keep showing whatever was passed via props if the full fetch fails.
      } finally {
        if (!cancelled) setLoadingAllProducts(false);
      }
    };
    void loadAll();
    return () => { cancelled = true; };
  }, []);

  // ── V21 Phase 38 — moderation queue (pending products) ──────────────────
  // Now that `allProducts` is declared above, derive the pending queue and
  // wire the Approve/Reject handler. The list refreshes automatically when
  // `allProducts` is reloaded; approve/reject optimistically flip the local
  // row so the queue shrinks without waiting for a reload.
  const [busyModerationId, setBusyModerationId] = useState<string | null>(null);
  const [actionModal, setActionModal] = useState<AdminActionModalState>(null);
  const [actionReason, setActionReason] = useState('');
  const actionModalRef = useRef<HTMLDivElement>(null);
  const closeActionModal = useCallback(() => {
    setActionModal(null);
    setActionReason('');
  }, []);
  useFocusTrap(actionModalRef, Boolean(actionModal), closeActionModal);

  const pendingModeration = allProducts.filter((p) => {
    const ms = p.moderationStatus;
    return ms === 'pending';
  });

  const executeModerationDecision = async (
    productId: string,
    decision: 'approve' | 'reject',
    reason?: string,
  ) => {
    setBusyModerationId(productId);
    try {
      await dataService.reviewProductModeration(productId, decision, reason);
      setAllProducts((prev) => prev.map((p) => p.id === productId
        ? { ...p, ...(decision === 'approve'
            ? { moderationStatus: 'approved' } as Partial<Product>
            : { moderationStatus: 'rejected' } as Partial<Product>) }
        : p));
      showToast(
        decision === 'approve'
          ? (isRtl ? 'تم اعتماد المنتج ✅' : 'Product approved ✅')
          : (isRtl ? 'تم رفض المنتج' : 'Product rejected'),
        'success',
      );
    } catch (err) {
      log.error('reviewProductModeration failed:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر تنفيذ الإجراء' : 'Could not complete the action', 'error');
    } finally {
      setBusyModerationId(null);
    }
  };

  const handleModerationDecision = (productId: string, decision: 'approve' | 'reject') => {
    if (decision === 'reject') {
      setActionReason('');
      setActionModal({ kind: 'rejectModeration', productId });
      return;
    }
    void executeModerationDecision(productId, 'approve');
  };

  // ── Verifications ────────────────────────────────────────────────────
  const [verifications, setVerifications] = useState<VendorVerification[]>([]);
  const [loadingVerifications, setLoadingVerifications] = useState(true);
  const [busyVerificationId, setBusyVerificationId] = useState<string | null>(null);

  const loadVerifications = useCallback(async () => {
    setLoadingVerifications(true);
    try {
      const v = await getPendingVerifications();
      setVerifications(v);
    } catch {
      showToast(isRtl ? 'تعذّر تحميل طلبات التوثيق' : 'Could not load verification requests', 'error');
    } finally {
      setLoadingVerifications(false);
    }
  }, [isRtl, showToast]);

  useEffect(() => { void loadVerifications(); }, [loadVerifications]);

  const executeReviewVerification = async (userId: string, decision: 'approved' | 'rejected', reason?: string) => {
    setBusyVerificationId(userId);
    try {
      await reviewVerification(userId, decision, reason);
      setVerifications((prev) => prev.filter((v) => v.userId !== userId));
      showToast(
        decision === 'approved'
          ? (isRtl ? 'تم توثيق البائع ✅' : 'Seller verified ✅')
          : (isRtl ? 'تم رفض الطلب' : 'Request rejected'),
        'success'
      );
    } catch (err) {
      log.error('Error reviewing verification:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر تنفيذ الإجراء' : 'Could not complete the action', 'error');
    } finally {
      setBusyVerificationId(null);
    }
  };

  const handleReviewVerification = (userId: string, decision: 'approved' | 'rejected') => {
    if (decision === 'rejected') {
      setActionReason('');
      setActionModal({ kind: 'rejectVerification', userId });
      return;
    }
    void executeReviewVerification(userId, 'approved');
  };

  // ── Comments moderation ──────────────────────────────────────────────
  // V22 Phase 1: comments moderation now reads from the
  // `products/{id}/comments/{commentId}` subcollection via a
  // collectionGroup query (NOT from the legacy `product.comments` array
  // embedded on the product doc, which V21-BACKEND Phase 2 stopped
  // writing). The query fetches the 50 newest non-hidden comments across
  // ALL products — moderators triage the recent queue. The productId for
  // each comment is extracted from the doc ref path
  // (`products/{productId}/comments/{commentId}` → ref.parent.parent.id)
  // and looked up against `allProducts` to render the product title.
  //
  // The only moderation action is `dataService.hideCommentAdmin`
  // (soft-delete: sets `hidden:true` — see FREE_TIER_MODE comment on
  // that function). There is NO hard-delete path —
  // comments are user content; hiding preserves the audit trail and
  // keeps the (productId, uid) anti-spam lock intact (GDPR-friendly).
  interface AdminCommentRow {
    productId: string;
    commentId: string;
    comment: Comment;
  }
  const [allComments, setAllComments] = useState<AdminCommentRow[]>([]);
  const [loadingComments, setLoadingComments] = useState(true);
  const [busyCommentId, setBusyCommentId] = useState<string | null>(null);

  const loadComments = useCallback(async () => {
    setLoadingComments(true);
    try {
      const rows = await dataService.getAdminRecentComments();
      setAllComments(rows);
    } catch (err) {
      log.error('Failed to load comments for moderation:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر تحميل التعليقات للمراجعة' : 'Could not load comments for review', 'error');
    } finally {
      setLoadingComments(false);
    }
  }, [isRtl, showToast]);

  useEffect(() => { void loadComments(); }, [loadComments]);

  const executeHideComment = async (productId: string, commentId: string) => {
    setBusyCommentId(commentId);
    try {
      await dataService.hideCommentAdmin(productId, commentId);
      // Optimistically drop the row so the queue shrinks without a reload.
      // The hidden:true flag is written server-side by the Cloud Function;
      // a re-run of loadComments would also exclude it.
      setAllComments((prev) => prev.filter((r) => r.commentId !== commentId));
      showToast(isRtl ? 'تم إخفاء التعليق' : 'Comment hidden', 'success');
    } catch (err) {
      log.error('hideComment failed:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر إخفاء التعليق — تأكد من صلاحيات الإدارة' : 'Could not hide comment — check admin permissions', 'error');
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleHideComment = (productId: string, commentId: string) => {
    setActionReason('');
    setActionModal({ kind: 'hideComment', productId, commentId });
  };

  // ── Products moderation ──────────────────────────────────────────────
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [productFilter, setProductFilter] = useState('');

  const executeDeleteProduct = async (productId: string) => {
    setBusyProductId(productId);
    try {
      await dataService.deleteProduct(productId);
      setAllProducts((prev) => prev.filter((p) => p.id !== productId));
      onProductsChanged(products.filter((p) => p.id !== productId));
      showToast(isRtl ? 'تم حذف الإعلان 🗑️' : 'Listing deleted 🗑️', 'success');
    } catch {
      showToast(isRtl ? 'تعذّر حذف الإعلان' : 'Could not delete listing', 'error');
    } finally {
      setBusyProductId(null);
    }
  };

  const handleDeleteProduct = (productId: string) => {
    setActionReason('');
    setActionModal({ kind: 'deleteProduct', productId });
  };

  const filteredProducts = allProducts.filter((p) => {
    const q = productFilter.trim().toLowerCase();
    if (!q) return true;
    return p.title.toLowerCase().includes(q) || p.titleEn.toLowerCase().includes(q) || p.farmerName.toLowerCase().includes(q);
  });

  // ── Promotion approvals ───────────────────────────────────────────────
  // ARCHITECTURE FIX (#9 in the audit): promotion requests used to live
  // inline on the product doc (`promotionRequested` / `promotionPackage`
  // fields) with no payment evidence and no audit trail, and approval did
  // a direct client `updateDoc(isFeatured: true)` — which only worked for
  // an admin because firestore.rules allowed it, with zero record of who
  // approved what or when. Now backed by a dedicated `promotion_requests`
  // collection (payment proof, transaction id, status, reviewedBy/At).
  //
  // CORRECTION (this pass): the paragraph used to say every decision goes
  // through the `reviewPromotionRequest` Cloud Function — that's the
  // designed end state, but it's currently misleading. This project is on
  // Firebase Spark (no Blaze attached), so that Cloud Function is NOT
  // deployed. `dataService.reviewPromotionRequest` below is the
  // FREE_TIER_MODE direct-client fallback (see its own doc-comment and
  // docs/FREE_TIER_MODE.md): it still flips the request's status AND the
  // product's isFeatured/isPromoted flags atomically, but via a
  // `writeBatch` from THIS browser tab, gated by firestore.rules
  // (hasAdminPermission('review_promotion') + MFA), not via Admin-SDK
  // server code. Same atomicity guarantee, different execution path —
  // switch this comment back once Blaze + functions/ are redeployed and
  // reviewPromotionRequestRemote() replaces the dataService call below.
  const [promotionRequests, setPromotionRequests] = useState<PromotionRequest[]>([]);
  const [loadingPromotions, setLoadingPromotions] = useState(true);
  const [busyPromotionId, setBusyPromotionId] = useState<string | null>(null);

  useEffect(() => {
    setLoadingPromotions(true);
    const unsubscribe = dataService.subscribeToPromotionRequests((reqs) => {
      setPromotionRequests(reqs);
      setLoadingPromotions(false);
    });
    return unsubscribe;
  }, []);

  const pendingPromotions = promotionRequests.filter((r) => r.status === 'pending');

  const executePromotionDecision = async (requestId: string, decision: 'approved' | 'rejected', reason?: string) => {
    setBusyPromotionId(requestId);
    try {
      await dataService.reviewPromotionRequest(requestId, decision, reason);
      if (decision === 'approved') {
        const req = promotionRequests.find((r) => r.id === requestId);
        if (req?.productId) {
          const apply = (p: Product) => p.id === req.productId ? { ...p, isFeatured: true, isPromoted: true, promotedPackage: req.packageId } : p;
          setAllProducts((prev) => prev.map(apply));
          onProductsChanged(products.map(apply));
        }
      }
      showToast(
        decision === 'approved'
          ? (isRtl ? 'تم اعتماد الإعلان المميز ⭐' : 'Featured ad approved ⭐')
          : (isRtl ? 'تم رفض طلب الترويج' : 'Promotion request rejected'),
        'success'
      );
    } catch (err) {
      log.error('Error reviewing promotion request:', err instanceof Error ? err : undefined);
      showToast(isRtl ? 'تعذّر تنفيذ الإجراء' : 'Could not complete the action', 'error');
    } finally {
      setBusyPromotionId(null);
    }
  };

  const handlePromotionDecision = (requestId: string, decision: 'approved' | 'rejected') => {
    if (decision === 'rejected') {
      setActionReason('');
      setActionModal({ kind: 'rejectPromotion', requestId });
      return;
    }
    void executePromotionDecision(requestId, 'approved');
  };

  // ── Ad reports moderation ──────────────────────────────────────────────
  const [reports, setReports] = useState<ProductReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(true);
  const [busyReportId, setBusyReportId] = useState<string | null>(null);
  const [reportFilter, setReportFilter] = useState<'pending' | 'all'>('pending');

  useEffect(() => {
    setLoadingReports(true);
    const unsubscribe = dataService.subscribeToReports((items) => {
      setReports(items);
      setLoadingReports(false);
    });
    return unsubscribe;
  }, []);

  const visibleReports = reports.filter((r) => reportFilter === 'all' || r.status === 'pending');
  const pendingReportsCount = reports.filter((r) => r.status === 'pending').length;
  const pendingReportReportersByProduct = new Map<string, Set<string>>();
  for (const rep of reports) {
    if (rep.status !== 'pending' || !rep.productId) continue;
    const reporterKey = rep.reporterId || rep.id;
    if (!reporterKey) continue;
    const set = pendingReportReportersByProduct.get(rep.productId) ?? new Set<string>();
    set.add(reporterKey);
    pendingReportReportersByProduct.set(rep.productId, set);
  }

  const handleReportDecision = async (report: ProductReport, decision: 'reviewed' | 'dismissed') => {
    if (!report.id) return;
    setBusyReportId(report.id);
    try {
      await dataService.updateReportStatus(report.id, decision, currentUser?.uid || 'admin');
      showToast(
        decision === 'reviewed'
          ? (isRtl ? 'تم تحديد البلاغ كمُراجَع ✅' : 'Report marked reviewed ✅')
          : (isRtl ? 'تم تجاهل البلاغ' : 'Report dismissed'),
        'success'
      );
    } catch {
      showToast(isRtl ? 'تعذّر تحديث حالة البلاغ' : 'Could not update report', 'error');
    } finally {
      setBusyReportId(null);
    }
  };

  const executeDeleteReportedProduct = async (report: ProductReport) => {
    setBusyReportId(report.id || null);
    try {
      await dataService.deleteProduct(report.productId);
      setAllProducts((prev) => prev.filter((p) => p.id !== report.productId));
      onProductsChanged(products.filter((p) => p.id !== report.productId));
      if (report.id) await dataService.updateReportStatus(report.id, 'reviewed', currentUser?.uid || 'admin');
      showToast(isRtl ? 'تم حذف الإعلان 🗑️' : 'Listing deleted 🗑️', 'success');
    } catch {
      showToast(isRtl ? 'تعذّر حذف الإعلان' : 'Could not delete listing', 'error');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDeleteReportedProduct = (report: ProductReport) => {
    setActionReason('');
    setActionModal({ kind: 'deleteReportedProduct', report });
  };

  const handleActionModalSubmit = async () => {
    if (!actionModal) return;
    const trimmedReason = actionReason.trim();
    if (actionModal.kind === 'rejectModeration') {
      if (!trimmedReason) {
        showToast(isRtl ? 'يجب كتابة سبب الرفض' : 'A rejection reason is required', 'error');
        return;
      }
      const id = actionModal.productId;
      closeActionModal();
      await executeModerationDecision(id, 'reject', trimmedReason);
      return;
    }
    if (actionModal.kind === 'rejectVerification') {
      const uid = actionModal.userId;
      closeActionModal();
      await executeReviewVerification(uid, 'rejected', trimmedReason || undefined);
      return;
    }
    if (actionModal.kind === 'rejectPromotion') {
      const id = actionModal.requestId;
      closeActionModal();
      await executePromotionDecision(id, 'rejected', trimmedReason || undefined);
      return;
    }
    if (actionModal.kind === 'hideComment') {
      const { productId, commentId } = actionModal;
      closeActionModal();
      await executeHideComment(productId, commentId);
      return;
    }
    if (actionModal.kind === 'deleteProduct') {
      const id = actionModal.productId;
      closeActionModal();
      await executeDeleteProduct(id);
      return;
    }
    if (actionModal.kind === 'deleteReportedProduct') {
      const rep = actionModal.report;
      closeActionModal();
      await executeDeleteReportedProduct(rep);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-start justify-center overflow-y-auto p-3 md:p-6" dir={isRtl ? 'rtl' : 'ltr'}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={isRtl ? 'لوحة الإدارة' : 'Admin panel'} className="w-full max-w-4xl bg-surface-container-low rounded-2xl shadow-2xl my-4 md:my-8 overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-error to-error text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5" />
            <div>
              <h2 className="font-sans font-bold text-base">{isRtl ? 'لوحة إدارة تيرونك' : 'Teronk Admin Panel'}</h2>
              <p className="text-3xs text-white/80 font-medium">{isRtl ? 'خاص بالمسؤولين فقط' : 'Administrators only'}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label={isRtl ? 'إغلاق' : 'Close'} className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors">
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Tabs — V20 RBAC: verifications + promotions are hidden from
            moderators (who can only review reports + hide comments/reviews).
            The server enforces the same permission matrix; hiding the tab
            here is just UX so a moderator never sees an action that would
            403 on click. */}
        <div className="flex gap-2 overflow-x-auto hide-scroll px-4 pt-4 pb-2">
          {/* verifications: admin + super_admin only */}
          {(adminRole === 'admin' || adminRole === 'super_admin') && (
            <TabButton
              active={tab === 'verifications'}
              onClick={() => setTab('verifications')}
              icon={<ShieldCheck className="w-3.5 h-3.5" />}
              label={isRtl ? 'طلبات التوثيق' : 'Verification Requests'}
              count={verifications.length}
            />
          )}
          {/* comments moderation: any admin role */}
          <TabButton
            active={tab === 'comments'}
            onClick={() => setTab('comments')}
            icon={<MessageSquareOff className="w-3.5 h-3.5" />}
            label={isRtl ? 'التعليقات' : 'Comments'}
            count={allComments.length}
          />
          {/* products: any admin role (delete_product permission) */}
          <TabButton
            active={tab === 'products'}
            onClick={() => setTab('products')}
            icon={<PackageX className="w-3.5 h-3.5" />}
            label={isRtl ? 'المنتجات' : 'Products'}
            count={products.length}
          />
          {/* V21 Phase 38 — moderation queue: any admin role (delete_product
              permission, same as the products tab). Lists pending products
              surfaced by the V21-BACKEND moderation pipeline. */}
          <TabButton
            active={tab === 'moderation'}
            onClick={() => setTab('moderation')}
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            label={isRtl ? 'قائمة المراجعة' : 'Moderation Queue'}
            count={pendingModeration.length}
          />
          {/* V21 Phase 38 — users: admin + super_admin only. Lists the
              newest 200 users with their V21 risk-score badge. */}
          {(adminRole === 'admin' || adminRole === 'super_admin') && (
            <TabButton
              active={tab === 'users'}
              onClick={() => setTab('users')}
              icon={<UsersIcon className="w-3.5 h-3.5" />}
              label={isRtl ? 'المستخدمون' : 'Users'}
              count={users.length}
            />
          )}
          {/* promotions: admin + super_admin only (review_promotion) */}
          {(adminRole === 'admin' || adminRole === 'super_admin') && (
            <TabButton
              active={tab === 'promotions'}
              onClick={() => setTab('promotions')}
              icon={<Star className="w-3.5 h-3.5" />}
              label={isRtl ? 'الإعلانات المميزة' : 'Featured Ads'}
              count={pendingPromotions.length}
            />
          )}
          {/* reports: any admin role */}
          <TabButton
            active={tab === 'reports'}
            onClick={() => setTab('reports')}
            icon={<Flag className="w-3.5 h-3.5" />}
            label={isRtl ? 'بلاغات الإعلانات' : 'Reports'}
            count={pendingReportsCount}
          />
        </div>

        {/* V21 Phase 38 — System Health widget (shown above the body on
            every tab so an admin always sees the live status). */}
        <div className="px-4 pt-3">
          <SystemHealthWidget
            isRtl={isRtl}
            snapshot={health}
            loading={healthLoading}
            onRefresh={refreshHealth}
          />
        </div>

        {/* Body */}
        <div className="px-4 pb-6 pt-2 max-h-[70vh] overflow-y-auto space-y-3">

          {/* ── Verification requests ── */}
          {tab === 'verifications' && (
            loadingVerifications ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-error" /></div>
            ) : verifications.length === 0 ? (
              <EmptyState text={isRtl ? 'لا توجد طلبات توثيق معلّقة حاليًا 🎉' : 'No pending verification requests 🎉'} />
            ) : verifications.map((v) => (
              <div key={v.userId} className="bg-surface-container-lowest rounded-xl border border-outline-variant p-4 flex flex-col sm:flex-row gap-4">
                <div className="w-full sm:w-32 h-24 rounded-lg overflow-hidden bg-surface-container flex-shrink-0">
                  {v.idImageUrl ? (
                    <SensitiveAssetPreview kind="verification" documentId={v.id || v.userId} field="idImageUrl" directUrl={v.idImageUrl} label="ID document" className="w-full h-full" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-outline-variant"><ImageOff className="w-6 h-6" /></div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm text-on-surface">{v.userName}</p>
                  <p className="text-3xs text-outline font-medium font-mono">{v.userId}</p>
                  {v.selfieUrl && (
                    <div className="mt-2 w-28 h-20 rounded-lg overflow-hidden border border-outline-variant">
                      <SensitiveAssetPreview kind="verification" documentId={v.id || v.userId} field="selfieUrl" directUrl={v.selfieUrl} label={isRtl ? 'السيلفي' : 'Verification selfie'} className="w-full h-full" />
                    </div>
                  )}
                  {v.idBackUrl && (
                    <div className="mt-2 w-28 h-20 rounded-lg overflow-hidden border border-outline-variant">
                      <SensitiveAssetPreview kind="verification" documentId={v.id || v.userId} field="idBackUrl" directUrl={v.idBackUrl} label={isRtl ? 'ظهر الهوية' : 'ID back'} className="w-full h-full" />
                    </div>
                  )}
                </div>
                <div className="flex sm:flex-col gap-2 justify-end">
                  <button
                    disabled={busyVerificationId === v.userId}
                    onClick={() => handleReviewVerification(v.userId, 'approved')}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-primary hover:bg-primary-dark text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />{isRtl ? 'توثيق' : 'Approve'}
                  </button>
                  <button
                    disabled={busyVerificationId === v.userId}
                    onClick={() => handleReviewVerification(v.userId, 'rejected')}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />{isRtl ? 'رفض' : 'Reject'}
                  </button>
                </div>
              </div>
            ))
          )}

          {/* ── Comments moderation ── */}
          {tab === 'comments' && (
            loadingComments ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-error" /></div>
            ) : allComments.length === 0 ? (
              <EmptyState text={isRtl ? 'لا توجد تعليقات لمراجعتها' : 'No comments to review'} />
            ) : allComments.map(({ productId, commentId, comment }) => {
              // Look up the parent product in the locally-cached
              // `allProducts` snapshot to show its title. If the product
              // was deleted or isn't in the cache (e.g. >300 products were
              // paged and this one is older), fall back to the raw id.
              const product = allProducts.find((p) => p.id === productId);
              const productLabel = product
                ? (isRtl ? product.title : product.titleEn)
                : productId;
              return (
                <div key={commentId} className="bg-surface-container-lowest rounded-xl border border-outline-variant p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-3xs text-outline font-medium mb-1">
                      {isRtl ? 'على إعلان: ' : 'On listing: '}<span className="text-on-surface-variant">{productLabel}</span>
                    </p>
                    <p className="text-xs font-semibold text-on-surface">{comment.name}</p>
                    <p className="text-sm text-on-surface-variant mt-1 break-words">{comment.text}</p>
                    <p className="text-3xs text-outline mt-1">{comment.date}</p>
                  </div>
                  <button
                    disabled={busyCommentId === commentId}
                    onClick={() => handleHideComment(productId, commentId)}
                    className="shrink-0 w-9 h-9 rounded-lg bg-secondary-container hover:bg-secondary-container text-on-secondary-container flex items-center justify-center transition-colors disabled:opacity-50"
                    title={isRtl ? 'إخفاء التعليق' : 'Hide comment'}
                    aria-label={isRtl ? 'إخفاء التعليق' : 'Hide comment'}
                  >
                    <MessageSquareOff className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}

          {/* ── Products moderation ── */}
          {tab === 'products' && (
            <>
              <input
                type="text"
                value={productFilter}
                onChange={(e) => setProductFilter(e.target.value)}
                placeholder={isRtl ? 'بحث بالاسم أو اسم المزارع...' : 'Search by title or farmer name...'}
                className="w-full h-10 px-3 rounded-lg border border-outline-variant text-sm bg-surface-container-lowest outline-none focus:border-error mb-1"
              />
              {filteredProducts.length === 0 ? (
                <EmptyState text={isRtl ? 'لا توجد منتجات مطابقة' : 'No matching products'} />
              ) : filteredProducts.map((p) => (
                <div key={p.id} className="bg-surface-container-lowest rounded-xl border border-outline-variant p-3 flex items-center gap-3">
                  <div className="w-14 h-14 rounded-lg overflow-hidden bg-surface-container flex-shrink-0">
                    {p.images?.[0] ? (
                      <img src={safeMediaUrl(p.images[0]) || SAFE_MEDIA_FALLBACK_SVG} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-outline-variant"><ImageOff className="w-5 h-5" /></div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-on-surface truncate">{isRtl ? p.title : p.titleEn}</p>
                    <p className="text-3xs text-outline font-medium">
                      {p.category}{p.listingType ? ` · ${p.listingType}` : ''} · {p.farmerName}
                    </p>
                  </div>
                  <button
                    disabled={busyProductId === p.id}
                    onClick={() => handleDeleteProduct(p.id)}
                    className="shrink-0 w-9 h-9 rounded-lg bg-error/10 hover:bg-error/10 text-error flex items-center justify-center transition-colors disabled:opacity-50"
                    title={isRtl ? 'حذف المنتج' : 'Delete product'}
                    aria-label={isRtl ? 'حذف المنتج' : 'Delete product'}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </>
          )}

          {/* ── V21 Phase 38 — Moderation queue ── */}
          {tab === 'moderation' && (
            loadingAllProducts ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-error" /></div>
            ) : pendingModeration.length === 0 ? (
              <EmptyState text={isRtl ? 'لا توجد منتجات معلّقة للمراجعة 🎉' : 'No pending products to review 🎉'} />
            ) : pendingModeration.map((p) => {
              const flags = (p as Product & { moderationFlags?: string[] }).moderationFlags || [];
              return (
                <div key={p.id} className="bg-surface-container-lowest rounded-xl border border-secondary/30 p-3 flex flex-col sm:flex-row gap-3">
                  <div className="w-full sm:w-14 h-14 rounded-lg overflow-hidden bg-surface-container flex-shrink-0">
                    {p.images?.[0] ? (
                      <img src={safeMediaUrl(p.images[0]) || SAFE_MEDIA_FALLBACK_SVG} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-outline-variant"><ImageOff className="w-5 h-5" aria-hidden="true" /></div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-on-surface truncate">{isRtl ? p.title : p.titleEn}</p>
                    <p className="text-3xs text-outline font-medium">
                      {p.category}{p.listingType ? ` · ${p.listingType}` : ''} · {p.farmerName}
                    </p>
                    {flags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {flags.map((f) => (
                          <span key={f} className="text-3xs font-semibold bg-secondary-container text-on-secondary-container border border-secondary/30 px-1.5 py-0.5 rounded-full">
                            {f}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex sm:flex-col gap-2 justify-end shrink-0">
                    <button
                      disabled={busyModerationId === p.id}
                      onClick={() => handleModerationDecision(p.id, 'approve')}
                      className="flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-primary hover:bg-primary-dark text-white text-xs font-semibold transition-colors disabled:opacity-50"
                      aria-label={isRtl ? 'اعتماد المنتج' : 'Approve product'}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {isRtl ? 'اعتماد' : 'Approve'}
                    </button>
                    <button
                      disabled={busyModerationId === p.id}
                      onClick={() => handleModerationDecision(p.id, 'reject')}
                      className="flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-xs font-semibold transition-colors disabled:opacity-50"
                      aria-label={isRtl ? 'رفض المنتج' : 'Reject product'}
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      {isRtl ? 'رفض' : 'Reject'}
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {/* ── V21 Phase 38 — Users + risk score ── */}
          {tab === 'users' && (
            loadingUsers ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-error" /></div>
            ) : users.length === 0 ? (
              <EmptyState text={isRtl ? 'لا يوجد مستخدمون' : 'No users'} />
            ) : users.map((u) => {
              const badge = getRiskScoreBadge(u.riskScore ?? null, u.riskLevel ?? null, isRtl);
              return (
                <div key={u.uid} className="bg-surface-container-lowest rounded-xl border border-outline-variant p-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-on-surface truncate">{u.name || (isRtl ? 'بدون اسم' : 'Unnamed')}</p>
                    <p className="text-3xs text-outline font-mono truncate">{u.uid}</p>
                    {u.email && <p className="text-3xs text-outline truncate">{u.email}</p>}
                  </div>
                  <span
                    className={`shrink-0 text-3xs font-semibold px-2 py-1 rounded-full border ${riskScoreBadgeClass(badge.color)}`}
                    title={isRtl ? 'درجة المخاطر' : 'Risk score'}
                  >
                    {badge.label}
                  </span>
                  {/* Super-admin-only: refresh this user's risk score on
                      demand. Hidden from admins/moderators because the
                      server-side `refreshRiskScore` requires the
                      `manage_admins` permission. */}
                  {adminRole === 'super_admin' && (
                    <button
                      disabled={busyUserId === u.uid || FREE_TIER_UNAVAILABLE.riskScoreRefresh}
                      onClick={() => handleRefreshUserRisk(u.uid)}
                      className="shrink-0 w-9 h-9 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface-variant flex items-center justify-center transition-colors disabled:opacity-50"
                      title={
                        FREE_TIER_UNAVAILABLE.riskScoreRefresh
                          ? (isRtl ? 'يحتاج ترقية Blaze — غير متاح حاليًا' : 'Needs a Blaze upgrade — not available yet')
                          : (isRtl ? 'إعادة حساب درجة المخاطر' : 'Recalculate risk score')
                      }
                      aria-label={isRtl ? 'إعادة حساب درجة المخاطر' : 'Recalculate risk score'}
                    >
                      <RefreshCw className={`w-4 h-4 ${busyUserId === u.uid ? 'animate-spin' : ''}`} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })
          )}

          {/* ── Featured ad approvals ── */}
          {tab === 'promotions' && (
            loadingPromotions ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-error" /></div>
            ) : pendingPromotions.length === 0 ? (
              <EmptyState text={isRtl ? 'لا توجد طلبات ترويج معلّقة' : 'No pending promotion requests'} />
            ) : pendingPromotions.map((r) => (
              <div key={r.id} className="bg-surface-container-lowest rounded-xl border border-outline-variant p-4 flex flex-col sm:flex-row gap-4">
                <div className="w-full sm:w-24 h-20 rounded-lg overflow-hidden bg-surface-container flex-shrink-0">
                  {r.paymentProofUrl ? (
                    <SensitiveAssetPreview kind="promotion" documentId={r.id!} field="paymentProofUrl" directUrl={r.paymentProofUrl} label="Payment receipt" className="w-full h-full" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-outline-variant"><ImageOff className="w-5 h-5" /></div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-on-surface truncate">{r.productTitle || r.productId}</p>
                  <p className="text-3xs text-outline font-medium mt-0.5">
                    {isRtl ? 'الباقة' : 'Package'}: {r.packageId} · {r.amount} EGP · {r.paymentMethod}
                  </p>
                  <p className="text-3xs text-outline font-mono mt-0.5">
                    {isRtl ? 'رقم العملية' : 'Txn ID'}: {r.transactionId} {r.senderInfo ? `· ${r.senderInfo}` : ''}
                  </p>
                </div>
                <div className="flex sm:flex-col gap-2 justify-end shrink-0">
                  <button
                    disabled={busyPromotionId === r.id}
                    onClick={() => handlePromotionDecision(r.id!, 'approved')}
                    className="flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-secondary-strong hover:bg-secondary-strong text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <Star className="w-3.5 h-3.5" />{isRtl ? 'اعتماد' : 'Approve'}
                  </button>
                  <button
                    disabled={busyPromotionId === r.id}
                    onClick={() => handlePromotionDecision(r.id!, 'rejected')}
                    className="flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />{isRtl ? 'رفض' : 'Reject'}
                  </button>
                </div>
              </div>
            ))
          )}

          {/* ── Ad reports moderation ── */}
          {tab === 'reports' && (
            <>
              <div className="flex gap-2 mb-1">
                <button
                  onClick={() => setReportFilter('pending')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${reportFilter === 'pending' ? 'bg-error text-white' : 'bg-surface-container-lowest border border-outline-variant text-on-surface-variant'}`}
                >
                  {isRtl ? 'المعلّقة فقط' : 'Pending only'}
                </button>
                <button
                  onClick={() => setReportFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${reportFilter === 'all' ? 'bg-error text-white' : 'bg-surface-container-lowest border border-outline-variant text-on-surface-variant'}`}
                >
                  {isRtl ? 'كل البلاغات' : 'All reports'}
                </button>
              </div>

              {loadingReports ? (
                <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-error" /></div>
              ) : visibleReports.length === 0 ? (
                <EmptyState text={isRtl ? 'لا توجد بلاغات لمراجعتها 🎉' : 'No reports to review 🎉'} />
              ) : visibleReports.map((r) => (
                <div key={r.id} className="bg-surface-container-lowest rounded-xl border border-outline-variant p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-on-surface truncate">{r.productTitle}</p>
                      <p className="text-3xs text-outline font-medium">
                        {isRtl ? 'المُبلِّغ: ' : 'Reporter: '}{r.reporterName}
                      </p>
                    </div>
                    <span className={`shrink-0 text-3xs px-2 py-1 rounded-full font-semibold ${
                      r.status === 'pending' ? 'bg-secondary-container text-on-secondary-container'
                      : r.status === 'reviewed' ? 'bg-primary-container text-primary-dark'
                      : 'bg-surface-container text-outline'
                    }`}>
                      {r.status === 'pending' ? (isRtl ? 'معلّق' : 'Pending') : r.status === 'reviewed' ? (isRtl ? 'تمت المراجعة' : 'Reviewed') : (isRtl ? 'مرفوض' : 'Dismissed')}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-3xs px-2 py-1 rounded-full bg-error/10 text-error font-medium">
                      {isRtl ? (REPORT_REASON_LABELS[r.reason]?.ar || r.reason) : (REPORT_REASON_LABELS[r.reason]?.en || r.reason)}
                    </span>
                    {r.status === 'pending' && (pendingReportReportersByProduct.get(r.productId)?.size ?? 0) >= 3 && (
                      <span className="text-3xs px-2 py-1 rounded-full bg-error text-white font-semibold">
                        {isRtl
                          ? `🚩 ${pendingReportReportersByProduct.get(r.productId)?.size} بلاغات — يُنصح بالإخفاء المؤقت`
                          : `🚩 ${pendingReportReportersByProduct.get(r.productId)?.size} reports — consider hiding`}
                      </span>
                    )}
                  </div>

                  {r.details && <p className="text-xs text-on-surface-variant break-words">{r.details}</p>}

                  {r.status === 'pending' && (
                    <div className="flex gap-2 pt-1">
                      <button
                        disabled={busyReportId === r.id}
                        onClick={() => handleReportDecision(r, 'reviewed')}
                        className="flex items-center gap-1 px-3 py-2 rounded-lg bg-primary hover:bg-primary-dark text-white text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />{isRtl ? 'تم التعامل معه' : 'Mark reviewed'}
                      </button>
                      <button
                        disabled={busyReportId === r.id}
                        onClick={() => handleReportDecision(r, 'dismissed')}
                        className="flex items-center gap-1 px-3 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />{isRtl ? 'تجاهل' : 'Dismiss'}
                      </button>
                      <button
                        disabled={busyReportId === r.id}
                        onClick={() => handleDeleteReportedProduct(r)}
                        className="flex items-center gap-1 px-3 py-2 rounded-lg bg-error/10 hover:bg-error/10 text-error text-xs font-semibold transition-colors disabled:opacity-50 ms-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />{isRtl ? 'حذف الإعلان' : 'Delete listing'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {actionModal && (
        <div
          className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={closeActionModal}
        >
          <div
            ref={actionModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-action-modal-title"
            className="w-full max-w-md bg-surface rounded-2xl border border-outline-variant shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="admin-action-modal-title" className="text-base font-bold text-on-surface">
              {actionModal.kind === 'rejectModeration' && (isRtl ? 'رفض المنتج' : 'Reject product')}
              {actionModal.kind === 'rejectVerification' && (isRtl ? 'رفض طلب التوثيق' : 'Reject verification request')}
              {actionModal.kind === 'rejectPromotion' && (isRtl ? 'رفض طلب الترويج' : 'Reject promotion request')}
              {actionModal.kind === 'hideComment' && (isRtl ? 'إخفاء التعليق' : 'Hide comment')}
              {actionModal.kind === 'deleteProduct' && (isRtl ? 'حذف الإعلان نهائيًا' : 'Delete listing permanently')}
              {actionModal.kind === 'deleteReportedProduct' && (isRtl ? 'حذف الإعلان المُبلَّغ عنه' : 'Delete reported listing')}
            </h3>

            {(actionModal.kind === 'rejectModeration' || actionModal.kind === 'rejectVerification' || actionModal.kind === 'rejectPromotion') ? (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-on-surface-variant">
                  {actionModal.kind === 'rejectModeration'
                    ? (isRtl ? 'سبب الرفض (مطلوب):' : 'Rejection reason (required):')
                    : (isRtl ? 'سبب الرفض (اختياري):' : 'Rejection reason (optional):')}
                </label>
                <textarea
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder={isRtl ? 'اكتب السبب بوضوح للبائع...' : 'Write a clear reason for the seller...'}
                  className="w-full px-3 py-2 rounded-xl border border-outline-variant bg-surface-container-lowest text-sm text-on-surface outline-none focus:border-primary"
                />
              </div>
            ) : (
              <p className="text-sm text-on-surface-variant">
                {actionModal.kind === 'hideComment' && (isRtl ? 'سيتم إخفاء هذا التعليق عن المستخدمين مع بقائه محفوظًا للمراجعة.' : 'This comment will be hidden from users while kept for audit.')}
                {actionModal.kind === 'deleteProduct' && (isRtl ? 'هل أنت متأكد من حذف هذا الإعلان وملفاته نهائيًا؟' : 'Are you sure you want to permanently delete this listing and its media?')}
                {actionModal.kind === 'deleteReportedProduct' && (isRtl ? 'هل أنت متأكد من حذف الإعلان المُبلَّغ عنه نهائيًا؟' : 'Are you sure you want to permanently delete this reported listing?')}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeActionModal}
                className="px-4 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-xs font-semibold transition-colors"
              >
                {isRtl ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => { void handleActionModalSubmit(); }}
                className="px-4 py-2 rounded-xl bg-error hover:bg-error/90 text-white text-xs font-semibold transition-colors"
              >
                {isRtl ? 'تأكيد' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
