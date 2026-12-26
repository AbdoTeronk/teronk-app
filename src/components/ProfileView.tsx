import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useFocusTrap } from '../hooks/use-focus-trap';
import type { UserData } from '../types';
import { 
  Heart, 
  Inbox, 
  MessageSquare, 
  Phone, 
  Headset, 
  Smartphone, 
  Wallet, 
  Building, 

  Copy, 
  CheckCircle, 
  Upload, 
  Sparkles,
  TrendingUp,
  X,
  Lock,
  RefreshCw,
  ShieldCheck,
  Zap,
  Clock,
  XCircle,
  AlertTriangle,
  Eye,
  MessageCircle,
  Bell,
  HandCoins
} from 'lucide-react';
import type { Product, PromotionRequest, ProductContact, SavedSearch, PriceOffer } from '../types';
import ProfileEditor from './ProfileEditor';
import VendorVerificationPanel from './VendorVerificationPanel';
import ProfileHeader from './ProfileHeader';
import AccountSettings from './AccountSettings';
import { dataService, generatePromotionTransactionRef } from '../lib/data-service';
import { FEATURE_FLAGS } from '../lib/feature-flags';
import { uploadToCloudinary } from '../lib/cloudinary';
import { exportMyDataRemote, deleteMyAccountRemote } from '../lib/firebase';
import { deleteMyAccountFreeTier } from '../lib/firebase/account-deletion';
import { FREE_TIER_UNAVAILABLE, FREE_TIER_MODE } from '../lib/free-tier-flags';

// Lazy: AdminPanel is only ever rendered for users with an adminRole
// (super_admin/admin/moderator — V20 RBAC), so it
// shouldn't ship in the bundle every regular user downloads.
const AdminPanel = React.lazy(() => import('./AdminPanel'));

// Fallback shown until the Firestore config doc loads (or if Firestore is
// unreachable). The real, admin-editable number lives in Firestore
// (config/paymentSettings) so a change reaches every user/device — update
// it there (via the Vodafone Cash wallet block in this admin panel) if it
// ever needs to change again, and this fallback stays in sync automatically.
const DEFAULT_VODAFONE_NUMBER = '01159851977';

import { AD_PACKAGES, type AdPackage } from '../mocks/seed-data';

import { createLogger } from '../lib/logger';
import { safeMediaUrl, SAFE_MEDIA_FALLBACK_SVG } from '../lib/url-safety';
import { isPromotionActive } from '../lib/promotion-tiers';
import { clickableProps } from '../lib/a11y';
const log = createLogger('ProfileView');

interface ProfileViewProps {
  lang: 'ar' | 'en';
  products: Product[];
  onProductSelect: (product: Product) => void;
  onAddProductClick: (packageId?: string) => void;
  onOpenChat?: (name: string, phone: string, avatar?: string, initialMsg?: string) => void;
  onToggleSold?: (productId: string, isSold: boolean) => void;
onDeleteProduct?: (productId: string) => void;
  currentUser?: UserData | null;
  onLogout?: () => void | Promise<void>;
  onLoginClick?: () => void;
  onUpdateProfile?: (updates: { name?: string; avatar?: string }) => void;
  onProductsUpdate?: (products: Product[]) => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
  // V20.2: in-app navigation to legal pages (avoid full page reload —
  // the SPA routes /privacy and /terms client-side).
  onOpenLegal?: (path: '/privacy' | '/terms') => void;
  // V38: fired when vendor verification is submitted so the parent can
  // refresh currentUser.vendorVerified without a full page reload.
  onVendorVerified?: () => void;
}

export default function ProfileView({ 
  lang, 
  products, 
  onProductSelect, 
  onAddProductClick, 
  onOpenChat,
        
onToggleSold,
onDeleteProduct,
  currentUser,
  onLogout,
  onLoginClick,
  onUpdateProfile,
  onProductsUpdate,
  showToast,
  onOpenLegal,
  onVendorVerified
}: ProfileViewProps) {
  const isRtl = lang === 'ar';
  const [showProfileEditor, setShowProfileEditor] = useState(false);

  const favoriteProducts = products.filter(p => p.isFavorite);
  // Products actually posted by the current user, matched against the
  // real ownerId (Firestore rules already enforce this server-side —
  // this filter just needs to match, so the UI doesn't offer a Delete
  // button on someone else's listing in the first place).
  const myAddedProducts = products.filter(p => p.ownerId === currentUser?.uid);

  // Payment state
  const [selectedAd, setSelectedAd] = useState<Product | null>(null);
  const [selectedPackage, setSelectedPackage] = useState<AdPackage | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const paymentModalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(paymentModalRef, showPaymentModal, () => setShowPaymentModal(false));
  const [paymentMethod] = useState<'vodafone'>('vodafone');
  const [senderInfo, setSenderInfo] = useState('');
  const [isConfirming, setIsConfirming] = useState(false);
  const [customEnterpriseName, setCustomEnterpriseName] = useState('');
  const [paymentError, setPaymentError] = useState('');

  // Vodafone Cash number — live-synced from Firestore (config/paymentSettings)
  // so an admin's update reaches every user/device, not just their own browser.
  const [vodafoneNumber, setVodafoneNumber] = useState(DEFAULT_VODAFONE_NUMBER);
  const [inputVodafoneNumber, setInputVodafoneNumber] = useState(DEFAULT_VODAFONE_NUMBER);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [adminNotification, setAdminNotification] = useState('');
  const [isSavingVodafoneNumber, setIsSavingVodafoneNumber] = useState(false);

  useEffect(() => {
    const unsubscribe = dataService.subscribeToPaymentNumber(DEFAULT_VODAFONE_NUMBER, (num) => {
      setVodafoneNumber(num);
      setInputVodafoneNumber(num);
    });
    return unsubscribe;
  }, []);
  
  const [profileReceiptPhoto, setProfileReceiptPhoto] = useState<string | null>(null);
  const [profileReceiptFile, setProfileReceiptFile] = useState<File | null>(null);

  // P0 FIX: this used to be a fake `setTimeout` that generated a random
  // "TRK-PAY-xxxxxx" reference client-side and called onPromoteProduct()
  // immediately — the listing was never actually reviewed by anyone, and
  // the UI called it "Instant Verification" even though isFeatured could
  // never really be set this way (firestore.rules blocks it for non-admins;
  // that call was silently failing). Now this holds the REAL
  // promotion_requests/{id} document created in Firestore — status is
  // always 'pending' until an admin approves it via reviewPromotionRequest.
  const [paymentReceipt, setPaymentReceipt] = useState<{
    refNo: string;
    date: string;
    method: string;
    amount: string;
    productName: string;
    productNameEn: string;
    packageNameAr: string;
    packageNameEn: string;
    status: 'pending';
  } | null>(null);

  // Live status of this user's own promotion_requests (pending/approved/
  // rejected) — previously there was no way to check this after closing
  // the payment modal; the "receipt" only existed in-session and vanished
  // on refresh, leaving the user with no visibility into their request.
  const [myPromotionRequests, setMyPromotionRequests] = useState<PromotionRequest[]>([]);

  // V20.2: GDPR right-to-portability (export) + right-to-erasure (delete)
  // state. Both are gated behind explicit confirm UI because they are
  // heavy/irreversible server actions.
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const deleteConfirmRef = useRef<HTMLDivElement>(null);
  useFocusTrap(deleteConfirmRef, showDeleteConfirm, () => { setShowDeleteConfirm(false); setDeleteConfirmText(''); });
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (!currentUser?.uid) { setMyPromotionRequests([]); return; }
    const unsubscribe = dataService.subscribeToMyPromotionRequests(currentUser.uid, setMyPromotionRequests);
    return unsubscribe;
  }, [currentUser?.uid]);

  // ─── Seller analytics: "كام حد كلمك" (contacts per listing) ─────────────
  // Subscribes to every verified_transactions doc where this user is the
  // product owner, then groups them by productId client-side so each "My
  // Ads" card can show a live contacts count next to the views count that's
  // already cached on the product doc (p.views). No new backend/collection —
  // see subscribeToMyProductContacts in data-service.ts.
  const [productContacts, setProductContacts] = useState<ProductContact[]>([]);
  useEffect(() => {
    if (!currentUser?.uid) { setProductContacts([]); return; }
    const unsubscribe = dataService.subscribeToMyProductContacts(currentUser.uid, setProductContacts);
    return unsubscribe;
  }, [currentUser?.uid]);

  const contactsByProduct = useMemo(() => {
    const map: Record<string, number> = {};
    for (const tx of productContacts) {
      if (tx.status === 'revoked') continue; // spam/abuse — don't count as a real lead
      map[tx.productId] = (map[tx.productId] || 0) + 1;
    }
    return map;
  }, [productContacts]);

  // ─── Saved searches / price alerts ("تنبيهاتي المحفوظة") ────────────────
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  useEffect(() => {
    if (!currentUser?.uid) { setSavedSearches([]); return; }
    const unsubscribe = dataService.subscribeToMySavedSearches(currentUser.uid, setSavedSearches);
    return unsubscribe;
  }, [currentUser?.uid]);

  // ─── Price offers ("عروض الأسعار") — V59, free-tier direct writes ──────
  // Two live feeds: offers I sent as a buyer, and offers I received on
  // my own listings as a seller. Both come from the same price_offers
  // collection (see subscribeToMyOffers/subscribeToReceivedOffers +
  // submitPriceOffer/respondToPriceOffer in data-service.ts).
  const [myOffers, setMyOffers] = useState<PriceOffer[]>([]);
  const [receivedOffers, setReceivedOffers] = useState<PriceOffer[]>([]);
  const [respondingOfferId, setRespondingOfferId] = useState<string | null>(null);

  useEffect(() => {
    if (!currentUser?.uid) { setMyOffers([]); return; }
    return dataService.subscribeToMyOffers(currentUser.uid, setMyOffers);
  }, [currentUser?.uid]);

  useEffect(() => {
    if (!currentUser?.uid) { setReceivedOffers([]); return; }
    return dataService.subscribeToReceivedOffers(currentUser.uid, setReceivedOffers);
  }, [currentUser?.uid]);

  const handleRespondToOffer = async (offerId: string, accept: boolean) => {
    setRespondingOfferId(offerId);
    try {
      await dataService.respondToPriceOffer(offerId, accept);
      showToast?.(
        accept ? (isRtl ? 'تم قبول العرض' : 'Offer accepted') : (isRtl ? 'تم رفض العرض' : 'Offer declined'),
        'success',
      );
    } catch (err) {
      log.error('Error responding to price offer:', err instanceof Error ? err : undefined);
      showToast?.(isRtl ? 'تعذّر تنفيذ العملية، حاول مرة أخرى' : 'Could not complete this action, please try again', 'error');
    } finally {
      setRespondingOfferId(null);
    }
  };

  const handleWithdrawOffer = async (offerId: string) => {
    setRespondingOfferId(offerId);
    try {
      await dataService.withdrawPriceOffer(offerId);
    } catch (err) {
      log.error('Error withdrawing price offer:', err instanceof Error ? err : undefined);
      showToast?.(isRtl ? 'تعذّر سحب العرض، حاول مرة أخرى' : 'Could not withdraw the offer, please try again', 'error');
    } finally {
      setRespondingOfferId(null);
    }
  };

  const handleToggleSavedSearch = async (s: SavedSearch) => {
    try {
      await dataService.toggleSavedSearch(s.id, !s.active);
    } catch (err) {
      log.error('Failed to toggle saved search', err instanceof Error ? err : undefined);
    }
  };

  const handleDeleteSavedSearch = async (id: string) => {
    try {
      await dataService.deleteSavedSearch(id);
    } catch (err) {
      log.error('Failed to delete saved search', err instanceof Error ? err : undefined);
    }
  };

  const handleOpenPromote = (product: Product) => {
    setSelectedAd(product);
    setSelectedPackage(AD_PACKAGES[1] ?? AD_PACKAGES[0] ?? null); // Default to Premium
    setSenderInfo('');
    setPaymentReceipt(null);
    setPaymentError('');
    setCustomEnterpriseName('');
    setProfileReceiptPhoto(null);
    setProfileReceiptFile(null);
    setShowPaymentModal(true);
  };

  // V70: takes the user straight to the "إعلان ممول" tab in AddProductView
  // with this exact package pre-selected — previously landed on the plain
  // listing-details tab, making them re-find and re-pick the package they
  // just chose one screen ago.
  const handleOpenPackageDirect = (pkg: AdPackage) => {
    onAddProductClick(pkg.id);
  };

  // P0 FIX: this now does a real submission instead of a simulation:
  //   1) validates the sender phone + receipt were actually filled in
  //      (previously nothing enforced this — you could hit confirm with
  //      an empty form and still get a "paid" receipt)
  //   2) uploads the receipt photo to Cloudinary and stores its URL
  //      (never store a full base64 image inside a Firestore document —
  //      it blows past the 1MiB document limit on any real photo)
  //   3) writes a `promotion_requests/{id}` doc with status 'pending'
  //      (see firestore.rules) instead of flipping isFeatured directly
  //   4) never calls onPromoteProduct — only an admin approval does that,
  //      atomically, via the reviewPromotionRequest Cloud Function.
  // V70: no longer asks for a manual "transaction id" — there was never
  // an input for it (a real dead-field bug: the check below always failed
  // since transactionId could never become non-empty), and Vodafone Cash
  // manual transfers between individuals don't reliably give the sender
  // one anyway. A reference is still generated (generatePromotionTransactionRef)
  // to satisfy firestore.rules' required field + the dedup lock; the real
  // verification is the admin checking the receipt photo against the
  // phone number below.
  const handleConfirmPayment = async () => {
    setPaymentError('');

    if (selectedPackage?.id === 'vip' && !selectedAd && !customEnterpriseName) {
      showToast?.(isRtl ? 'يرجى كتابة اسم الشركة / علامتك التجارية للمتابعة' : 'Please enter your brand/company name to proceed', 'error');
      return;
    }
    if (!selectedAd) {
      showToast?.(isRtl ? 'يرجى اختيار الإعلان المراد ترويجه' : 'Please select the listing to promote', 'error');
      return;
    }
    if (!currentUser?.uid) {
      showToast?.(isRtl ? 'يرجى تسجيل الدخول أولاً' : 'Please log in first', 'error');
      return;
    }
    if (!senderInfo.trim()) {
      setPaymentError(isRtl
        ? 'يرجى إدخال رقم المحفظة اللي حوّلت منه قبل التأكيد'
        : 'Please enter the wallet/phone number you transferred from before confirming');
      return;
    }
    if (!profileReceiptFile) {
      setPaymentError(isRtl ? 'يرجى إرفاق صورة إيصال التحويل' : 'Please attach a photo of the transfer receipt');
      return;
    }

    setIsConfirming(true);
    try {
      const paymentProofUrl = await uploadToCloudinary(profileReceiptFile, `teronk/promotion-receipts/${currentUser.uid}`, 'receiptImage', 'image');

      const finalPrice = selectedPackage ? selectedPackage.price : 150;
      // NOTE: `amount` and `productTitle` are intentionally NOT sent —
      // the Cloud Function derives the real price from packageId and the
      // real product title from the product doc itself (Fixes #3/#4), so
      // anything sent here for those two would be ignored anyway. Sending
      // `finalPrice` in the receipt below is purely for the on-screen
      // summary; it's cosmetic, not what actually gets stored/trusted.
      const requestId = await dataService.submitPromotionRequest({
        productId: selectedAd.id,
        packageId: selectedPackage?.id || 'premium',
        paymentMethod,
        transactionId: generatePromotionTransactionRef(currentUser.uid),
        senderInfo: senderInfo.trim(),
        paymentProofUrl,
      });

      const date = new Date().toLocaleString(isRtl ? 'ar-EG' : 'en-US', {
        year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
      });
      const finalPeriod = selectedPackage ? (isRtl ? selectedPackage.periodAr : selectedPackage.periodEn) : (isRtl ? 'شهر' : 'month');

      setPaymentReceipt({
        refNo: requestId,
        date,
        method: paymentMethod === 'vodafone' ? (isRtl ? 'فودافون كاش (محفظة هاتف)' : 'Vodafone Cash') : (isRtl ? 'تحويل حساب بنكي' : 'Bank Transfer'),
        amount: `${finalPrice} EGP / ${finalPeriod}`,
        productName: selectedAd.title,
        productNameEn: selectedAd.titleEn,
        packageNameAr: selectedPackage ? selectedPackage.titleAr : '',
        packageNameEn: selectedPackage ? selectedPackage.titleEn : '',
        status: 'pending',
      });
      showToast?.(isRtl ? 'تم إرسال طلب الترويج للمراجعة ✅' : 'Promotion request submitted for review ✅', 'success');
    } catch (err) {
      log.error('Error submitting promotion request:', err instanceof Error ? err : undefined);
      setPaymentError(isRtl ? 'تعذّر إرسال الطلب، حاول مرة أخرى' : 'Could not submit the request, please try again');
    } finally {
      setIsConfirming(false);
    }
  };

  const handleCopyText = (text: string, message: string) => {
    // AUDIT FIX: same false-success bug as ProductDetailsView's share
    // button — clipboard.writeText() can reject, and the success toast
    // used to fire unconditionally right after it regardless of outcome.
    navigator.clipboard.writeText(text)
      .then(() => showToast?.(message, 'success'))
      .catch(() => showToast?.(isRtl ? 'تعذّر النسخ' : 'Could not copy', 'error'));
  };

  // V20.2: GDPR Art. 20 — right to data portability. Triggers the
  // exportMyData Cloud Function and downloads the result as a JSON file.
  // The user gets a complete copy of their own data (PII included —
  // that's the point of portability). Show a "preparing" state because
  // the server-side scan can take a few seconds on a large account.
  const handleExportMyData = async (): Promise<void> => {
    if (!currentUser?.uid) return;
    if (FREE_TIER_UNAVAILABLE.exportMyData) return;
    setIsExporting(true);
    try {
      const data = await exportMyDataRemote();
      // Trigger a client-side JSON download (Blob URL). The data never
      // leaves the user's own browser — it came from Firestore via the
      // callable, and we're just persisting it locally for them.
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `teronk-data-export-${currentUser.uid}-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast?.(isRtl ? 'تم تصدير بياناتك بنجاح' : 'Your data export is ready', 'success');
    } catch (err) {
      log.error('exportMyData failed:', err instanceof Error ? err : undefined);
      const msg = err instanceof Error ? err.message : '';
      const isRateLimited = /resource-exhausted|تجاوزت|الحد/.test(msg);
      showToast?.(
        isRateLimited
          ? (isRtl ? 'تم تصدير بياناتك مرة اليوم — حاول غدًا' : 'Daily export limit reached — try again tomorrow')
          : (isRtl ? 'تعذّر تصدير بياناتك، حاول مرة أخرى' : 'Could not export your data, please try again'),
        'error',
      );
    } finally {
      setIsExporting(false);
    }
  };

  // V20.2: GDPR Art. 17 — right to erasure. Requires the user to type
  // DELETE in a confirm dialog so a stray tap can't trigger an
  // irreversible deletion. On success, the Auth user is gone + the
  // profile is anonymized; we sign out locally + reload so the SPA
  // returns to the login screen.
  const handleDeleteMyAccount = async (): Promise<void> => {
    if (!currentUser?.uid) return;
    // V70 AUDIT FIX (Play blocker): previously returned early under
    // FREE_TIER_MODE, leaving in-app account deletion permanently
    // unavailable — a hard Google Play policy violation (apps with
    // account creation MUST offer in-app deletion). The free-tier
    // fallback below performs a real deletion (guards → PII
    // anonymization → Auth account removal) within rules permissions.
    if (deleteConfirmText !== 'DELETE') {
      showToast?.(isRtl ? 'اكتب كلمة DELETE بالكامل للتأكيد' : 'Type DELETE in full to confirm', 'error');
      return;
    }
    setIsDeleting(true);
    try {
      // V70.2 R8 UNIFICATION: routing is now keyed on FREE_TIER_MODE —
      // NOT on FREE_TIER_UNAVAILABLE.deleteMyAccount. The old routing
      // (`if (FREE_TIER_UNAVAILABLE.deleteMyAccount)`) read a hardcoded
      // literal that could never flip, so even after migrating to Blaze
      // + flipping FREE_TIER_MODE to false the app would have kept using
      // the Spark client path forever and never reached the audited
      // server flow. The flag itself is now false (see
      // free-tier-flags.ts — the fallback EXISTS), and FREE_TIER_MODE is
      // the single switch the owner flips at migration time.
      if (FREE_TIER_MODE) {
        // Spark path — client-side flow (see lib/firebase/account-deletion.ts).
        await deleteMyAccountFreeTier(currentUser.uid);
      } else {
        // Blaze path — audited server-side flow (gdpr.ts callable).
        await deleteMyAccountRemote({ confirm: 'DELETE' });
      }
      showToast?.(isRtl ? 'تم حذف حسابك بنجاح' : 'Your account has been deleted', 'success');
      // Clear local state + reload to the login screen.
      localStorage.removeItem('teronk_current_user');
      localStorage.removeItem('teronk_favorites');
      void onLogout?.();
      setTimeout(() => window.location.assign('/'), 1500);
    } catch (err) {
      log.error('deleteMyAccount failed:', err instanceof Error ? err : undefined);
      const msg = err instanceof Error ? err.message : '';
      const isRateLimited = /resource-exhausted|تجاوزت|الحد/.test(msg);
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      // R12: the Blaze callable now answers a stale session with
      // failed-precondition + "يرجى إعادة تسجيل الدخول…" — show that
      // message as-is (it tells the user exactly what to do).
      const isRecentLogin = /requires-recent-login|انتهت صلاحية الجلسة|إعادة تسجيل الدخول|سجّل الدخول مجددًا/.test(msg);
      const isFailedPrecondition = code.includes('failed-precondition') || /failed-precondition|نشطة|قيد الانتظار|super_admin|الإداريين/.test(msg);
      showToast?.(
        isRateLimited
          ? (isRtl ? 'تم تجاوز حد المحاولات اليومي (3) — حاول غدًا' : 'Daily attempt limit (3) reached — try tomorrow')
          : isRecentLogin
          ? msg
          : isFailedPrecondition
          ? (isRtl ? 'تعذّر الحذف: ' + msg : 'Cannot delete: ' + msg)
          : (isRtl ? 'تعذّر حذف الحساب، حاول مرة أخرى' : 'Could not delete the account, please try again'),
        'error',
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-8 pb-12 text-right" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Profile Header Block */}
      <ProfileHeader
        currentUser={currentUser}
        lang={lang}
        myListingsCount={myAddedProducts.length}
        favoritesCount={favoriteProducts.length}
        onEditProfile={() => setShowProfileEditor(true)}
        onLogout={onLogout}
        onLoginClick={onLoginClick}
        onOpenChat={onOpenChat}
      />

      {/* 👑 App Owner Control Panel — any admin role (V20 RBAC).
          Payment-config editing is gated to super_admin below. */}
      {currentUser?.adminRole && (
      <div className="bg-gradient-to-r from-error/10 via-tertiary/5 to-on-surface/5 p-5 md:p-6 rounded-2xl border-2 border-error/20 shadow-md space-y-4 animate-fade-in text-right" dir="rtl">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-error/10 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">👑</span>
            <div>
              <h3 className="font-sans font-semibold text-sm text-error">
                {isRtl ? "لوحة تحكم صاحب التطبيق (خاص بالمالك)" : "App Owner Control Panel"}
              </h3>
              <p className="text-3xs text-outline font-medium mt-0.5">
                {isRtl ? "تحكم كامل وبث فوري لجميع طرق الدفع عبر Firestore" : "Full real-time control over payment methods (Firestore-backed)"}
              </p>
            </div>
          </div>
          <span className="text-3xs bg-error/10 text-error px-2 py-0.5 rounded-full font-semibold self-start sm:self-auto">
            {isRtl ? "وضع المسؤول النشط" : "Active Administrator"}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setIsAdminPanelOpen(true)}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-error hover:bg-error/90 active:scale-[0.99] text-white text-xs font-semibold rounded-xl shadow-md transition-all"
        >
          🛡️ {isRtl ? "فتح لوحة إدارة Admin Panel" : "Open Admin Panel"}
        </button>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-on-surface">
              {isRtl ? "📱 تعديل رقم محفظة فودافون كاش للمدفوعات" : "📱 Edit Vodafone Cash Payment Number"}
            </h4>
            <p className="text-[10.5px] text-outline leading-relaxed font-semibold">
              {isRtl
                ? "اكتب الرقم الجديد بالأسفل. سيتم بثه فوراً عبر Firestore لجميع الأجهزة والمستخدمين."
                : "Type the new number below. It will update instantly across all devices via Firestore."}
            </p>

            {/* V20: payment-config editing is super_admin-only (matches the
                firestore.rules manage_payment_config permission). Admins and
                moderators can still SEE the current number (read is public
                via config/paymentSettings), but only a super_admin with MFA
                can change it — same gate the server enforces. */}
            {currentUser?.adminRole === 'super_admin' ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={inputVodafoneNumber}
                  onChange={(e) => setInputVodafoneNumber(e.target.value)}
                  placeholder="مثال: 01012345678"
                  className="flex-1 h-11 px-3 text-sm font-medium font-mono tracking-wider text-right border-2 border-error/30 focus:border-error bg-[var(--color-surface-container-lowest)] rounded-xl shadow-sm text-on-surface"
                  dir="ltr"
                />
                <button
                  type="button"
                  disabled={isSavingVodafoneNumber}
                  onClick={async () => {
                    if (!inputVodafoneNumber || inputVodafoneNumber.trim().length < 8) {
                      showToast?.(isRtl ? 'يرجى إدخال رقم هاتف صحيح!' : 'Please enter a valid phone number!', 'error');
                      return;
                    }
                    setIsSavingVodafoneNumber(true);
                    try {
                      await dataService.setPaymentNumber(inputVodafoneNumber.trim());
                      setAdminNotification(isRtl ? `🎉 تم تحديث رقم المحفظة بنجاح إلى ${inputVodafoneNumber}` : `🎉 Success! Wallet number updated to ${inputVodafoneNumber}`);
                      setTimeout(() => setAdminNotification(''), 4000);
                    } catch (err) {
                      showToast?.(isRtl ? 'خطأ في التحديث!' : 'Error updating number!', 'error');
                      log.error('setPaymentNumber failed', err instanceof Error ? err : undefined);
                    } finally {
                      setIsSavingVodafoneNumber(false);
                    }
                  }}
                  className="h-11 px-4 bg-error hover:bg-error/90 active:scale-95 text-white text-xs font-semibold rounded-xl shadow-md cursor-pointer transition-all flex items-center gap-1.5 disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{isRtl ? "حفظ التغييرات" : "Save Changes"}</span>
                </button>
              </div>
            ) : (
              <p className="text-xs font-medium text-on-secondary-container bg-secondary-container border border-secondary/30 rounded-lg p-2">
                {isRtl
                  ? '🔒 تعديل رقم المحفظة متاح فقط لـ super_admin. راسل المالك لتغييره.'
                  : '🔒 Editing the wallet number requires super_admin. Contact the owner to change it.'}
              </p>
            )}

            {adminNotification && (
              <p className="text-xs font-semibold text-primary bg-primary-container p-2 rounded-lg border border-primary/30 animate-pulse">
                {adminNotification}
              </p>
            )}
          </div>

          <div className="bg-surface-container-lowest/80 p-3.5 rounded-xl border border-error/10 flex flex-col justify-between">
            <div className="space-y-1">
              <span className={`text-3xs font-medium text-error uppercase block ${isRtl ? 'tracking-normal' : 'tracking-widest'}`}>{isRtl ? "الرقم النشط حالياً" : "Currently Active Wallet"}</span>
              <div className="text-xl font-extrabold font-mono text-error tracking-wider flex items-center gap-2 justify-end">
                <span>{vodafoneNumber}</span>
                <span className="text-sm">📱</span>
              </div>
            </div>
            <div className="text-3xs text-outline leading-normal border-t border-outline-variant/50 pt-2 mt-2 font-medium">
              💡 {isRtl 
                ? "جميع عمليات الترويج للمنتجات والاشتراكات الجديدة ستعرض للعملاء الرقم الجديد المكتوب أعلاه تلقائياً." 
                : "All prospective product promotions and package deals will automatically showcase the updated wallet details."}
            </div>
          </div>
        </div>
      </div>
      )}

      {isAdminPanelOpen && currentUser?.adminRole && (
        <React.Suspense fallback={null}>
          <AdminPanel
            lang={lang}
            products={products}
            onClose={() => setIsAdminPanelOpen(false)}
            onProductsChanged={(updated) => onProductsUpdate?.(updated)}
            showToast={showToast || (() => {})}
            currentUser={currentUser}
          />
        </React.Suspense>
      )}

      {/* Ad Promotion & Billing Hub Card / Packages Board */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 justify-start md:justify-end border-b border-outline-variant/50 pb-2">
          <Sparkles className="w-5 h-5 text-secondary" />
          <h3 className="font-sans font-bold text-base text-on-surface">
            {isRtl ? "باقات تيرونك الإعلانية (للتجار والمزارعين والشركات) ⭐" : "Teronk Advertising Packages (Traders, Growers & Enterprise Brands) ⭐"}
          </h3>
        </div>
        
        <p className="text-xs text-outline leading-relaxed text-right">
          {isRtl 
            ? "روّج لمنتجاتك الزراعية ومحاصيلك، أو أعلن عن شركتك (مبيدات - أسمدة - معدات - شحن) لتصل لآلاف العملاء والمشترين فوراً داخل منصة تيرونك عبر رقم فودافون كاش المسجل لدينا."
            : "Promote your agricultural yields or advertise your company (fertilizers, pesticides, equipment, shipping) to reach thousands of growers and buyers instantly inside Teronk."}
        </p>

        {/* The Grid of 4 Packages */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          {AD_PACKAGES.map((pkg) => {
            const isVip = pkg.id === 'vip';
            return (
              <div 
                key={pkg.id}
                className={`bg-gradient-to-br ${pkg.color} border-2 rounded-2xl p-4 flex flex-col justify-between shadow-sm hover:shadow-md transition-all duration-200 relative overflow-hidden text-right`}
              >
                {isVip && (
                  <div className={`absolute top-0 left-0 bg-primary text-on-primary text-3xs font-semibold px-3 py-1 rounded-br-xl uppercase ${isRtl ? 'tracking-normal' : 'tracking-wider'}`}>
                    {isRtl ? "الأعلى طلباً للشركات" : "Enterprise Best"}
                  </div>
                )}
                
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xl">{pkg.badge}</span>
                    <span className={`text-3xs font-medium uppercase bg-black/5 px-2.5 py-0.5 rounded-full text-on-surface ${isRtl ? 'tracking-normal' : 'tracking-wider'}`}>
                      {isRtl ? pkg.periodAr : pkg.periodEn}
                    </span>
                  </div>

                  <div>
                    <h4 className="font-sans font-semibold text-xs text-on-surface">
                      {isRtl ? pkg.titleAr : pkg.titleEn}
                    </h4>
                    <div className="flex items-baseline gap-1 mt-1 justify-start">
                      <span className="text-lg font-bold text-on-surface">{pkg.price}</span>
                      <span className="text-3xs text-outline font-medium">{isRtl ? "جنيه مصري" : "EGP"}</span>
                    </div>
                  </div>

                  {/* Feature list */}
                  <ul className="space-y-1.5 border-t border-outline-variant/40 pt-2.5">
                    {(isRtl ? pkg.featuresAr : pkg.featuresEn).map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-1.5 text-[10.5px] leading-relaxed text-on-surface-variant font-semibold">
                        <span className="text-primary text-xs mt-0.5">✓</span>
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4">
                  <button
                    onClick={() => handleOpenPackageDirect(pkg)}
                    className="w-full py-2 bg-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-cta-accent)] font-semibold rounded-xl text-3xs transition-all cursor-pointer flex items-center justify-center gap-1.5 active:scale-[.98]"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>{isRtl ? "اشترك وادفع الآن" : "Subscribe & Pay"}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* My Promotion Requests — live status tracker */}
        {myPromotionRequests.length > 0 && (
          <div className="bg-[var(--color-surface-container-lowest)] border border-outline-variant/50 rounded-2xl p-4 space-y-2 text-right">
            <h5 className="text-xs font-medium text-on-surface">
              {isRtl ? "طلبات الترويج الخاصة بي" : "My Promotion Requests"}
            </h5>
            {myPromotionRequests.slice(0, 5).map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 bg-surface-container-low rounded-xl px-3 py-2">
                <span className="text-xs font-medium text-on-surface-variant truncate">{r.productTitle || r.productId}</span>
                {r.status === 'pending' && (
                  <span className="flex items-center gap-1 text-3xs font-semibold text-secondary-text shrink-0">
                    <Clock className="w-3 h-3" />{isRtl ? "قيد المراجعة" : "Pending"}
                  </span>
                )}
                {r.status === 'approved' && (
                  <span className="flex items-center gap-1 text-3xs font-semibold text-primary shrink-0">
                    <CheckCircle className="w-3 h-3" />{isRtl ? "تم الاعتماد" : "Approved"}
                  </span>
                )}
                {r.status === 'rejected' && (
                  <span className="flex items-center gap-1 text-3xs font-semibold text-error shrink-0">
                    <XCircle className="w-3 h-3" />{isRtl ? "مرفوض" : "Rejected"}
                  </span>
                )}
                {r.status === 'cancelled' && (
                  <span className="text-3xs font-semibold text-outline shrink-0">{isRtl ? "ملغى" : "Cancelled"}</span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* My Saved Searches / price alerts */}
        {savedSearches.length > 0 && (
          <div className="bg-[var(--color-surface-container-lowest)] border border-outline-variant/50 rounded-2xl p-4 space-y-2 text-right">
            <h5 className="text-xs font-medium text-on-surface flex items-center justify-end gap-1.5">
              <span>{isRtl ? "تنبيهاتي المحفوظة" : "My Saved Alerts"}</span>
              <Bell className="w-3.5 h-3.5 text-primary" />
            </h5>
            {savedSearches.map((s) => {
              const parts: string[] = [];
              if (s.query) parts.push(`"${s.query}"`);
              if (s.category) parts.push(s.category);
              if (s.maxPrice != null) parts.push(isRtl ? `أقل من ${s.maxPrice} ج.م` : `under ${s.maxPrice} EGP`);
              return (
                <div key={s.id} className="flex items-center justify-between gap-3 bg-surface-container-low rounded-xl px-3 py-2">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedSearch(s.id)}
                      className="w-6 h-6 rounded-full flex items-center justify-center text-error/70 hover:bg-error/10 cursor-pointer"
                      aria-label={isRtl ? "حذف التنبيه" : "Delete alert"}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSavedSearch(s)}
                      className={`text-3xs font-semibold px-2 py-1 rounded-full cursor-pointer ${
                        s.active
                          ? 'bg-primary/10 text-primary'
                          : 'bg-surface-container text-outline'
                      }`}
                    >
                      {s.active ? (isRtl ? "مفعّل" : "On") : (isRtl ? "متوقف" : "Off")}
                    </button>
                  </div>
                  <span className="text-xs font-medium text-on-surface-variant truncate">
                    {parts.join(' · ') || (isRtl ? "كل الإعلانات الجديدة" : "All new listings")}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Price offers received on my listings (seller side) */}
        {receivedOffers.filter(o => o.status === 'pending').length > 0 && (
          <div className="bg-[var(--color-surface-container-lowest)] border border-outline-variant/50 rounded-2xl p-4 space-y-2 text-right">
            <h5 className="text-xs font-medium text-on-surface flex items-center justify-end gap-1.5">
              <span>{isRtl ? "عروض أسعار واردة" : "Offers received"}</span>
              <HandCoins className="w-3.5 h-3.5 text-primary" />
            </h5>
            {receivedOffers.filter(o => o.status === 'pending').map((o) => (
              <div key={o.id} className="flex flex-col gap-2 bg-surface-container-low rounded-xl px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-on-surface truncate">{isRtl ? o.productTitle : o.productTitleEn}</span>
                  <span className="text-sm font-bold text-primary shrink-0">{o.offerAmount} {o.currency}</span>
                </div>
                {o.message && <p className="text-3xs text-on-surface-variant">{o.message}</p>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={respondingOfferId === o.id}
                    onClick={() => handleRespondToOffer(o.id, true)}
                    className="flex-1 h-8 rounded-lg bg-primary text-on-primary text-3xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    {isRtl ? "قبول" : "Accept"}
                  </button>
                  <button
                    type="button"
                    disabled={respondingOfferId === o.id}
                    onClick={() => handleRespondToOffer(o.id, false)}
                    className="flex-1 h-8 rounded-lg bg-surface-container text-error text-3xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    {isRtl ? "رفض" : "Decline"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Price offers I sent as a buyer */}
        {myOffers.length > 0 && (
          <div className="bg-[var(--color-surface-container-lowest)] border border-outline-variant/50 rounded-2xl p-4 space-y-2 text-right">
            <h5 className="text-xs font-medium text-on-surface flex items-center justify-end gap-1.5">
              <span>{isRtl ? "عروضي المرسلة" : "My sent offers"}</span>
              <HandCoins className="w-3.5 h-3.5 text-primary" />
            </h5>
            {myOffers.map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-3 bg-surface-container-low rounded-xl px-3 py-2">
                <div className="flex items-center gap-1.5 shrink-0">
                  {o.status === 'pending' && (
                    <button
                      type="button"
                      disabled={respondingOfferId === o.id}
                      onClick={() => handleWithdrawOffer(o.id)}
                      className="text-3xs font-semibold px-2 py-1 rounded-full bg-surface-container text-outline disabled:opacity-40 cursor-pointer"
                    >
                      {isRtl ? "سحب" : "Withdraw"}
                    </button>
                  )}
                  <span className={`text-3xs font-semibold px-2 py-1 rounded-full ${
                    o.status === 'accepted' ? 'bg-primary/10 text-primary'
                    : o.status === 'rejected' ? 'bg-error/10 text-error'
                    : o.status === 'withdrawn' ? 'bg-surface-container text-outline'
                    : 'bg-secondary/10 text-secondary'
                  }`}>
                    {o.status === 'accepted' ? (isRtl ? "مقبول" : "Accepted")
                      : o.status === 'rejected' ? (isRtl ? "مرفوض" : "Declined")
                      : o.status === 'withdrawn' ? (isRtl ? "مسحوب" : "Withdrawn")
                      : (isRtl ? "قيد الانتظار" : "Pending")}
                  </span>
                </div>
                <span className="text-xs font-medium text-on-surface-variant truncate">
                  {isRtl ? o.productTitle : o.productTitleEn} · {o.offerAmount} {o.currency}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* My Listed Products Quick-Promote Bar */}
        {myAddedProducts.length > 0 && (
          <div className="bg-surface-container-low border border-outline-variant/50 p-4 rounded-2xl flex flex-col md:flex-row items-center justify-between gap-3 text-right">
            <div>
              <h5 className="text-xs font-medium text-on-surface">
                {isRtl ? "هل تريد ترقية أحد محاصيلك المعروضة؟" : "Want to promote one of your listed harvests?"}
              </h5>
              <p className="text-xs text-outline mt-0.5">
                {isRtl ? "اختر محصولك أدناه لتطبيق إحدى باقات الترويج عليه فوراً لتنشيط المبيعات." : "Select your product below to quickly apply a premium package and boost exposure."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 justify-end">
              {myAddedProducts.map(p => {
                const isFeatured = isPromotionActive(p);
                return (
                  <button
                    key={p.id}
                    onClick={() => handleOpenPromote(p)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                      isFeatured 
                        ? 'bg-primary-container text-primary-dark border border-primary/30' 
                        : 'bg-[var(--color-surface-container-lowest)] text-on-surface border border-outline-variant hover:border-primary shadow-xs'
                    }`}
                  >
                    <span>{isRtl ? p.title : p.titleEn}</span>
                    {isFeatured ? (
                      <span className="text-3xs bg-primary-container text-on-primary-container px-1 py-px rounded font-semibold">★ {isRtl ? "مروج" : "Promoted"}</span>
                    ) : (
                      <span className="text-3xs bg-primary/10 text-primary px-1 py-px rounded font-semibold">{isRtl ? "ترقية" : "Promote"}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Direct Contact & Chat Support Section */}
      <div className="bg-gradient-to-br from-white to-secondary-container/30 rounded-2xl p-5 border border-primary/20 shadow-sm space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/15 text-primary flex items-center justify-center flex-shrink-0">
            <Headset className="w-5 h-5 text-primary" />
          </div>
          <div className="flex-1 text-right">
            <h4 className="font-sans font-medium text-sm text-primary">
              {isRtl ? "مركز التواصل المباشر والدعم الفني" : "Direct Contact & Support Center"}
            </h4>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              {isRtl 
                ? "هل تحتاج للمساعدة بخصوص تجارة، شحن أو أسعار؟ تواصل معنا فوراً هاتفياً أو عبر الشات." 
                : "Need help with deals, shipping, or pricing? Contact us instantly via phone or chat."
              }
            </p>
          </div>
        </div>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Phone Call Option */}
          <a
            href="tel:+201554665350"
            onClick={() => {
              // Copy to clipboard first (best-effort — the tel: link still
              // works even if this fails, so just swallow a rejection
              // instead of leaving an unhandled promise rejection).
              navigator.clipboard.writeText('+20 155 466 5350').catch(() => {});
            }}
            className="flex items-center justify-center gap-2 py-2.5 px-4 bg-[var(--color-surface-container-lowest)] hover:bg-surface-container-low border border-outline rounded-xl text-xs font-medium transition-all active:scale-[.98] cursor-pointer text-on-surface"
          >
            <Phone className="w-4 h-4 text-primary" />
            <span>
              {isRtl ? "اتصل بنا: +20 155 466 5350" : "Call support: +20 155 466 5350"}
            </span>
          </a>

          {/* WhatsApp Support Option */}
          <button
            onClick={() => onOpenChat && onOpenChat(isRtl ? 'مركز دعم عملاء تيرونك' : 'Teronk Customer Support Hub', '+20 155 466 5350')}
            className="flex items-center justify-center gap-2 py-2.5 px-4 bg-primary hover:bg-primary-container text-white rounded-xl text-xs font-medium transition-all active:scale-[.98] cursor-pointer"
          >
            <MessageSquare className="w-4 h-4 text-on-surface" />
            <span className="text-on-surface">
              {isRtl ? "تواصل معنا عبر واتساب" : "Contact us on WhatsApp"}
            </span>
          </button>
        </div>
      </div>

      {/* ✅ Vendor Verification Panel — shown for logged-in non-guest users */}
      {FEATURE_FLAGS.ENABLE_VENDOR_VERIFICATION && currentUser && currentUser.provider !== 'guest' && (
        <section className="space-y-3">
          <h3 className="font-sans font-bold text-base text-primary">
            {isRtl ? "توثيق حساب البائع" : "Seller Verification"}
          </h3>
          <VendorVerificationPanel
            userId={currentUser.uid ?? ''}
            userName={currentUser.name}
            lang={lang}
            vendorVerified={currentUser.vendorVerified}
            onVerified={onVendorVerified}
          />
        </section>
      )}

      {/* Wishlist Favorites */}
      <section className="space-y-4">
        <h3 className="font-sans font-bold text-base text-primary">
          {isRtl ? "المحاصيل المفضلة لديك" : "Your Wishlist Harvests"}
        </h3>
        
        {favoriteProducts.length === 0 ? (
          <div className="p-5 sm:p-5 sm:p-8 text-center bg-[var(--color-surface-container-lowest)] rounded-xl border border-outline-variant/25">
            <Heart className="w-8 h-8 text-outline mx-auto mb-2" />
            <p className="text-xs text-outline">
              {isRtl ? "لم تقم بإضافة أي منتج للمفضلة بعد." : "You haven't favorited any listings yet."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {favoriteProducts.map((p) => (
              <div
                key={p.id}
                {...clickableProps(() => onProductSelect(p))}
                className="bg-[var(--color-surface-container-lowest)] p-2.5 rounded-xl border border-outline-variant/30 text-right cursor-pointer hover:shadow-sm"
              >
                <img src={safeMediaUrl(p.images[0]) || SAFE_MEDIA_FALLBACK_SVG} alt={p.title} className="w-full h-24 object-cover rounded-lg mb-2" referrerPolicy="no-referrer" loading="lazy" decoding="async" />
                <h4 className="text-xs font-medium text-on-surface truncate h-5">
                  {isRtl ? p.title : p.titleEn}
                </h4>
                <div className="flex justify-between items-center mt-1">
                  <p className="text-xs font-semibold text-primary">
                    {p.price} {isRtl ? p.unit : p.unitEn}
                  </p>
                  {isPromotionActive(p) && (
                    <span className="text-3xs bg-secondary-container text-on-secondary-container px-1 py-px rounded font-semibold">★ {isRtl ? "مميز" : "Ad"}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* User Added Listings */}
      <section className="space-y-4">
        <div className="flex justify-between items-center">
          <h3 className="font-sans font-bold text-base text-primary">
            {isRtl ? "منتجات قمت بنشرها" : "Harvests Listed by You"}
          </h3>
          <button 
            onClick={() => onAddProductClick()}
            className="text-xs text-primary font-medium hover:underline"
          >
            {isRtl ? "+ نشر منتج جديد" : "+ Add Product"}
          </button>
        </div>

        {myAddedProducts.length === 0 ? (
          <div className="p-5 sm:p-5 sm:p-8 text-center bg-[var(--color-surface-container-lowest)] rounded-xl border border-outline-variant/25">
            <Inbox className="w-8 h-8 text-outline mx-auto mb-2" />
            <p className="text-xs text-outline mb-3">
              {isRtl ? "لم تقم بنشر أي إعلانات محاصيل بعد." : "You haven't listed any harvests yet."}
            </p>
            <button
              onClick={() => onAddProductClick()}
              className="px-4 py-1.5 bg-primary text-white rounded-full text-3xs font-medium cursor-pointer"
            >
              {isRtl ? "أضف الآن" : "Add Now"}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {myAddedProducts.map((p) => {
              const isFeatured = isPromotionActive(p);
              return (
                <div
                  key={p.id}
                  className="bg-[var(--color-surface-container-lowest)] p-2.5 rounded-xl border border-outline-variant/30 text-right hover:shadow-sm relative flex flex-col justify-between"
                >
                  <div {...clickableProps(() => onProductSelect(p))} className="cursor-pointer">
                    <div className="relative">
                      <img src={safeMediaUrl(p.images[0]) || SAFE_MEDIA_FALLBACK_SVG} alt={p.title} className="w-full h-24 object-cover rounded-lg mb-2" referrerPolicy="no-referrer" loading="lazy" decoding="async" />
                      {isFeatured && (
                        <span className="absolute top-1.5 right-1.5 bg-primary text-white text-3xs font-semibold px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
                          <Sparkles className="w-2.5 h-2.5" />
                          <span>{isRtl ? "إعلان مميز نشط" : "Promoted Active"}</span>
                        </span>
                      )}
                    </div>
                    <h4 className="text-xs font-medium text-on-surface truncate h-5">
                      {isRtl ? p.title : p.titleEn}
                    </h4>
                    <p className="text-xs font-semibold text-primary pt-0.5 mb-1">
                      {p.price} {isRtl ? p.unit : p.unitEn}
                    </p>
                    {/* Seller analytics: views (cached, refreshed every 15 min
                        by the aggregateViewCounters function) + contacts
                        (verified_transactions for this product, revoked ones
                        excluded — see contactsByProduct above). */}
                    {(() => {
                      const views = p.views ?? 0;
                      const contacts = contactsByProduct[p.id] || 0;
                      const conversion = views > 0 ? Math.round((contacts / views) * 100) : null;
                      return (
                        <div className="flex items-center gap-2 text-3xs font-medium text-outline mb-2" dir="ltr">
                          <span className="flex items-center gap-0.5" title={isRtl ? 'عدد المشاهدات' : 'Views'}>
                            <Eye className="w-3 h-3" /> {views.toLocaleString(isRtl ? 'ar-EG' : 'en-US')}
                          </span>
                          <span className="flex items-center gap-0.5" title={isRtl ? 'عدد اللي كلموك' : 'Contacts'}>
                            <MessageCircle className="w-3 h-3" /> {contacts.toLocaleString(isRtl ? 'ar-EG' : 'en-US')}
                          </span>
                          {conversion !== null && (
                            <span className="text-primary" title={isRtl ? 'نسبة التحويل (اتصال/مشاهدة)' : 'Conversion (contacts/views)'}>
                              {conversion}%
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  
                  {/* Action buttons: Promote & Mark Sold */}
                  <div className="pt-2 border-t border-outline-variant/50 mt-1 flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenPromote(p)}
                      className={`w-full py-1.5 rounded-lg text-3xs font-medium transition-all flex items-center justify-center gap-1 cursor-pointer ${
                        isFeatured 
                          ? 'bg-primary-container text-primary-dark border border-primary/30 hover:bg-primary-container'
                          : 'bg-primary/10 hover:bg-primary/25 text-primary border border-primary/20'
                      }`}
                    >
                      {isFeatured ? (
                        <>
                          <CheckCircle className="w-3.5 h-3.5 text-primary" />
                          <span>{isRtl ? "تفاصيل الدفع المميز" : "Promote billing details"}</span>
                        </>
                      ) : (
                        <>
                          <TrendingUp className="w-3.5 h-3.5" />
                          <span>{isRtl ? "ترقية الإعلان" : "Promote listing"}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleSold?.(p.id, !p.isSold)}
                      className={`w-full py-1.5 rounded-lg text-3xs font-medium transition-all flex items-center justify-center gap-1 cursor-pointer border ${
                        p.isSold 
                          ? 'bg-surface-container-low text-outline border-outline-variant hover:bg-surface-container'
                          : 'bg-[var(--color-surface-container-lowest)] text-on-surface border-outline-variant hover:bg-surface-container-low shadow-xs'
                      }`}
                    >
                      {p.isSold ? <CheckCircle className="w-3.5 h-3.5 text-outline" /> : <Zap className="w-3.5 h-3.5 text-secondary" />}
                      <span>
                        {p.isSold 
                          ? (isRtl ? "تم البيع بنجاح ✓" : "Sold Out ✓") 
                          : (isRtl ? "تغيير لـ 'تم البيع'" : "Mark as Sold")
                        }
                      </span>
                    </button>                    <button
                      type="button"
                      onClick={() => { if (window.confirm(isRtl ? 'متأكد إنك عايز تحذف الإعلان ده؟ 🗑️' : 'Delete this listing? 🗑️')) onDeleteProduct?.(p.id); }}
                      className="w-full py-1.5 rounded-lg text-3xs font-medium transition-all flex items-center justify-center gap-1 cursor-pointer border bg-error/10 text-error border-error/30 hover:bg-error/20"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{isRtl ? "حذف الإعلان 🗑️" : "Delete Listing 🗑️"}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* AD BILLING & PAYMENT MODAL GATED ON showPaymentModal */}
      {showPaymentModal && (selectedAd || selectedPackage) && (
        <div className="fixed inset-0 bg-[var(--color-on-surface)]/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto animate-fade-in" dir="rtl">
          <div ref={paymentModalRef} role="dialog" aria-modal="true" aria-label={isRtl ? 'الدفع' : 'Payment'} className="bg-[var(--color-surface-container-lowest)] rounded-xl max-w-lg w-full overflow-hidden border border-outline-variant/50 shadow-2xl flex flex-col my-8">
            {/* Header */}
            <div className="bg-gradient-to-r from-primary to-secondary p-5 text-white flex items-center justify-between">
              <div className="text-right">
                <span className={`text-3xs uppercase font-semibold bg-white/20 px-2 py-0.5 rounded-full inline-block mb-1 text-white ${isRtl ? 'tracking-normal' : 'tracking-wider'}`}>
                  {isRtl ? "بوابة تيرونك للدفع الإعلاني" : "Teronk Ad Billing Gateway"}
                </span>
                <h3 className="text-sm md:text-base font-semibold leading-tight">
                  {selectedAd 
                    ? (isRtl ? `ترقية المحصول المميز لـ: ${selectedAd.title}` : `Promoting Crop: ${selectedAd.titleEn}`)
                    : (isRtl ? `الاشتراك في: ${selectedPackage?.titleAr}` : `Subscribing to: ${selectedPackage?.titleEn}`)}
                </h3>
              </div>
              <button 
                onClick={() => setShowPaymentModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/25 flex items-center justify-center text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 md:p-6 space-y-5 overflow-y-auto max-h-[70vh] text-right">
              
              {/* Receipt View if already paid successfully */}
              {paymentReceipt ? (
                <div className="space-y-4 animate-scale-in">
                  <div className="p-4 bg-primary-container border-2 border-dashed border-primary/40 rounded-2xl text-center space-y-2">
                    <div className="w-12 h-12 rounded-full bg-primary-container text-primary flex items-center justify-center mx-auto">
                      <CheckCircle className="w-7 h-7" />
                    </div>
                    <h4 className="font-sans font-bold text-on-primary-container text-base">
                      {isRtl ? "تمت عملية الدفع وإرسال الإعلان للمراجعة!" : "Payment Sent & Awaiting Verification!"}
                    </h4>
                    <p className="text-xs text-primary-dark font-medium">
                      {isRtl 
                        ? "شكراً لك! تم إرسال إيصال الدفع بنجاح. سيتم تفعيل باقتك الإعلانية خلال دقائق معدودة بعد مراجعة المعاملة." 
                        : "Thank you! Your payment verification has been uploaded. Your ad status will be activated within minutes."}
                    </p>
                  </div>

                  {/* Digital Invoice Receipt details */}
                  <div className="bg-surface-container-low border border-outline rounded-2xl p-5 space-y-3 font-mono text-xs text-on-surface-variant">
                    <div className="flex items-center justify-between border-b border-dashed border-outline-variant pb-2">
                      <span className="font-sans text-outline">{isRtl ? "رقم الفاتورة المرجعي:" : "Invoice Ref No:"}</span>
                      <span className="font-bold text-on-surface">{paymentReceipt.refNo}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-outline-variant pb-2">
                      <span className="font-sans text-outline">{isRtl ? "الباقة المطلوبة:" : "Selected Package:"}</span>
                      <span className="font-bold text-on-surface">{isRtl ? paymentReceipt.packageNameAr : paymentReceipt.packageNameEn}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-outline-variant pb-2">
                      <span className="font-sans text-outline">{isRtl ? "النشاط / المنتج المروج:" : "Promoted Target:"}</span>
                      <span className="font-bold text-on-surface">{isRtl ? paymentReceipt.productName : paymentReceipt.productNameEn}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-outline-variant pb-2">
                      <span className="font-sans text-outline">{isRtl ? "مبلغ الدفع:" : "Amount paid:"}</span>
                      <span className="font-bold text-primary">{paymentReceipt.amount}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-outline-variant pb-2">
                      <span className="font-sans text-outline">{isRtl ? "طريقة الدفع المستخدمة:" : "Payment Method:"}</span>
                      <span className="font-bold text-on-surface">{paymentReceipt.method}</span>
                    </div>
                    <div className="flex items-center justify-between pb-1">
                      <span className="font-sans text-outline">{isRtl ? "تاريخ ووقت المعاملة:" : "Timestamp:"}</span>
                      <span className="text-on-surface-variant font-medium">{paymentReceipt.date}</span>
                    </div>
                  </div>


                  <div className="flex gap-3">
                    <button
                      onClick={() => {
                        window.print();
                      }}
                      className="flex-1 py-2.5 bg-surface-container hover:bg-surface-container-high text-on-surface-variant border border-outline rounded-xl text-xs font-medium transition-all cursor-pointer"
                    >
                      {isRtl ? "طباعة الفاتورة 📄" : "Print Invoice 📄"}
                    </button>
                    <button
                      onClick={() => setShowPaymentModal(false)}
                      className="flex-1 py-2.5 bg-primary hover:bg-primary-container text-white rounded-xl text-xs font-medium transition-all cursor-pointer"
                    >
                      {isRtl ? "إغلاق النافذة" : "Close"}
                    </button>
                  </div>
                </div>
              ) : (
                /* Unpaid Interactive Wizard */
                <div className="space-y-5">
                  
                  {/* Dynamic Package Selection Tabs INSIDE Modal */}
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-on-surface-variant block text-right">
                      {isRtl ? "١. حدد أو غيّر باقة الترويج المطلوبة:" : "1. Choose or Change Ad Package:"}
                    </label>
                    <div className="grid grid-cols-4 gap-1.5" dir={isRtl ? 'rtl' : 'ltr'}>
                      {AD_PACKAGES.map((pkg) => {
                        const isSelected = selectedPackage?.id === pkg.id;
                        return (
                          <button
                            type="button"
                            key={pkg.id}
                            onClick={() => setSelectedPackage(pkg)}
                            className={`p-2 rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all ${
                              isSelected
                                ? 'border-primary bg-primary/10 text-primary font-bold'
                                : 'border-outline-variant/50 bg-surface-container-low text-outline hover:bg-surface-container'
                            }`}
                          >
                            <span className="text-base">{pkg.badge}</span>
                            <span className="text-3xs font-semibold leading-tight text-center">
                              {isRtl ? pkg.titleAr.replace(/^[^\s]+\s/, '') : pkg.titleEn.replace(/^[^\s]+\s/, '')}
                            </span>
                            <span className="text-3xs font-medium text-on-surface-variant mt-0.5">{pkg.price} ج</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Summary card based on selected package */}
                  <div className="bg-secondary-container/70 border border-primary/20 rounded-2xl p-4 flex gap-3 items-start text-right">
                    <TrendingUp className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4 className="text-xs font-semibold text-primary">
                        {isRtl 
                          ? `رسوم الباقة: ${selectedPackage?.price} جنيه / ${selectedPackage?.periodAr}` 
                          : `Package Fee: EGP ${selectedPackage?.price} / ${selectedPackage?.periodEn}`}
                      </h4>
                      <p className="text-xs text-on-surface-variant leading-relaxed font-semibold">
                        {isRtl 
                          ? `تفاصيل باقتك: ${selectedPackage?.featuresAr.join(' • ')}`
                          : `Benefits: ${selectedPackage?.featuresEn.join(' • ')}`}
                      </p>
                    </div>
                  </div>

                  {/* VIP / Enterprise Brand Name input */}
                  {selectedPackage?.id === 'vip' && !selectedAd && (
                    <div className="flex flex-col gap-1 bg-secondary-container/40 p-3.5 border border-secondary-container/60 rounded-2xl text-right">
                      <label className="text-xs font-medium text-on-secondary-container flex items-center gap-1.5 justify-start">
                        <Building className="w-4 h-4 text-secondary" />
                        <span>{isRtl ? "اسم شركتك أو علامتك التجارية (إجباري لباقة الشركات):" : "Your Brand or Company Name (Required for the Enterprise package):"}</span>
                      </label>
                      <input 
                        type="text"
                        required
                        value={customEnterpriseName}
                        onChange={(e) => setCustomEnterpriseName(e.target.value)}
                        placeholder={isRtl ? "مثال: شركة تيرونك للأسمدة والمعدات" : "e.g., Teronk Fertilizers & Shipping Corp"}
                        className="w-full h-10 px-3 mt-1 rounded-xl border border-secondary/30 focus:border-secondary text-right text-xs bg-[var(--color-surface-container-lowest)] text-on-secondary-container"
                        dir="rtl"
                      />
                    </div>
                  )}


                  {/* Global Payment Gateway Interface */}
                  <div className="space-y-4 bg-surface-container-high p-5 rounded-xl border border-outline-variant shadow-lg text-on-surface animate-fade-in" dir="rtl">
                    {/* Security Header */}
                    <div className="flex items-center justify-between border-b border-[var(--color-outline)]/80 pb-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-[var(--color-success-bg)]/10 border border-success-light/20 flex items-center justify-center text-[var(--color-success-light)]">
                          <ShieldCheck className="w-5 h-5" />
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-semibold text-on-surface block">
                            {isRtl ? `بوابة الدفع العالمية المشفرة (${selectedPackage?.price} ج.م)` : `Global Encrypted Gateway (${selectedPackage?.price} EGP)`}
                          </span>
                          <span className="text-3xs text-[var(--color-success-light)] font-medium flex items-center gap-1">
                            <Lock className="w-3 h-3" />
                            <span>{isRtl ? "تشفير آمن" : "Secure Transaction"}</span>
                          </span>
                        </div>
                      </div>
                      <span className="text-3xs font-semibold bg-primary-container/30 text-primary border border-primary/30 px-3 py-1 rounded-full">
                        {isRtl ? "قيد المراجعة بعد الإرسال" : "Pending Review After Submission"}
                      </span>
                    </div>

                    {/* Vodafone Cash Wallet Block */}
                    <div className="bg-surface-container border border-outline-variant p-4 rounded-2xl text-right space-y-3 animate-fade-in">
                      <div className="flex items-center justify-between text-xs font-medium text-primary">
                        <span className="flex items-center gap-1.5">
                          <Smartphone className="w-4 h-4 text-primary" />
                          <span>{isRtl ? "المحفظة المعتمدة لفودافون كاش" : "Official Vodafone Cash Wallet"}</span>
                        </span>
                        <span className="text-3xs text-[var(--color-success-light)] bg-[var(--color-success-bg)]/10 border border-success-light/20 px-2 py-0.5 rounded-full font-medium">
                          {isRtl ? "حساب موثق رسمي" : "Official Verified"}
                        </span>
                      </div>
                      <div className="bg-surface-container-lowest p-3 rounded-xl border border-outline-variant flex items-center justify-between font-mono text-base font-bold text-primary tracking-wider">
                        <button
                          type="button"
                          onClick={() => handleCopyText(vodafoneNumber, isRtl ? 'تم نسخ رقم فودافون كاش!' : 'Copied Vodafone number!')}
                          className="text-3xs bg-primary-container/40 hover:bg-primary-container/60 text-primary px-3 py-1.5 rounded-lg border border-primary/30 transition-all flex items-center gap-1.5 cursor-pointer font-sans"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{isRtl ? "نسخ الرقم" : "Copy"}</span>
                        </button>
                        <span>{vodafoneNumber}</span>
                      </div>
                      <p className="text-xs text-[var(--color-on-surface-variant)] leading-relaxed">
                        {isRtl 
                          ? `يرجى تحويل مبلغ ${selectedPackage?.price} ج.م إلى الرقم أعلاه، ثم أدخل رقم محفظتك وأرفق صورة الإيصال.`
                          : `Please send EGP ${selectedPackage?.price} to the number above, enter your phone and upload receipt.`}
                      </p>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-[var(--color-outline)] text-right">
                        {/* Sender Mobile Number */}
                        <div className="flex flex-col gap-1 text-right">
                          <label className="text-xs font-semibold text-[var(--color-on-surface-variant)] block">
                            {isRtl ? "رقم الموبايل المحوّل منه (رقم حسابك):" : "Sender Phone Number:"}
                          </label>
                          <input 
                            type="tel"
                            value={senderInfo}
                            onChange={(e) => setSenderInfo(e.target.value)}
                            className="w-full h-10 px-3.5 bg-surface-container-lowest border border-outline-variant focus:border-primary rounded-xl text-xs font-medium text-on-surface text-left font-mono focus:outline-none"
                            placeholder="01012345678"
                            dir="ltr"
                          />
                        </div>

                        {/* Photo Receipt Uploader */}
                        <div className="flex flex-col gap-1.5 text-right">
                          <label className="text-xs font-medium text-[var(--color-on-surface-variant)] flex items-center justify-between">
                            <span className="text-3xs text-primary bg-primary-container/30 border border-primary/20 px-2.5 py-0.5 rounded-full">
                              {isRtl ? "مطلوب لمراجعة الطلب" : "Required for review"}
                            </span>
                            <span>{isRtl ? "إرفاق صورة إيصال التحويل 📸" : "Upload Photo Receipt 📸"}</span>
                          </label>

                          <input 
                            type="file" 
                            id="profile-receipt-file-input" 
                            accept="image/*" 
                            className="hidden" 
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                setProfileReceiptFile(file);
                                const reader = new FileReader();
                                reader.onload = (ev) => {
                                  setProfileReceiptPhoto(ev.target?.result as string);
                                };
                                reader.readAsDataURL(file);
                              }
                            }}
                          />

                          {profileReceiptPhoto ? (
                            <div className="p-3 bg-success-bg/60 border border-success-light/40 rounded-2xl flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <img 
                                  src={profileReceiptPhoto} 
                                  alt="Receipt Screenshot" 
                                  className="w-14 h-14 object-cover rounded-xl border border-success-light/40 shadow-sm"
                                loading="lazy" decoding="async" />
                                <div className="text-right">
                                  <span className="text-xs font-semibold text-[var(--color-success-light)] block">
                                    {isRtl ? "✅ تم إرفاق صورة الإيصال بنجاح" : "✅ Receipt photo uploaded"}
                                  </span>
                                  <span className="text-3xs text-[var(--color-success-light)] font-medium block">
                                    {isRtl ? "جاهز للتأكيد النهائي والحجز" : "Ready for final confirmation"}
                                  </span>
                                </div>
                              </div>
                              <label 
                                htmlFor="profile-receipt-file-input"
                                className="px-3 py-1.5 bg-surface-container border border-outline-variant text-on-surface-variant hover:bg-surface-container-high rounded-xl text-3xs font-semibold cursor-pointer transition-colors"
                              >
                                {isRtl ? "تغيير" : "Change"}
                              </label>
                            </div>
                          ) : (
                            <label 
                              htmlFor="profile-receipt-file-input"
                              className="p-4 border-2 border-dashed border-outline-variant hover:border-primary bg-surface-container-lowest/60 hover:bg-surface-container-lowest rounded-2xl flex flex-col items-center justify-center gap-2 cursor-pointer transition-all"
                            >
                              <Upload className="w-6 h-6 text-primary" />
                              <span className="text-xs font-semibold text-[var(--color-on-surface-variant)]">
                                {isRtl ? "اضغط هنا لاختيار صورة إيصال التحويل" : "Click here to upload photo receipt"}
                              </span>
                              <span className="text-3xs text-[var(--color-on-surface-variant)] font-medium">
                                {isRtl ? "التقط صورة للشاشة أو اختر الإيصال من الاستوديو" : "Take photo or select from gallery"}
                              </span>
                            </label>
                          )}
                        </div>
                      </div>

                    {paymentError && (
                      <div className="p-2.5 bg-error/10 border border-error/30 rounded-xl text-xs text-error font-medium text-center">
                        {paymentError}
                      </div>
                    )}

                    {/* Form action buttons */}
                    <div className="flex gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowPaymentModal(false)}
                        className="flex-1 py-3 rounded-2xl border border-outline-variant text-on-surface-variant hover:bg-surface-container font-medium transition-all text-xs cursor-pointer"
                      >
                        {isRtl ? "إلغاء وتراجع" : "Cancel"}
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmPayment}
                        disabled={isConfirming}
                        className="flex-[2] py-3 bg-success-bg hover:bg-success-bg/85 text-on-success rounded-2xl font-semibold transition-all shadow-lg shadow-primary-deep/50 active:scale-[.98] flex items-center justify-center gap-2 cursor-pointer text-xs"
                      >
                        {isConfirming ? (
                          <span className="flex items-center gap-2">
                            <span className="w-4 h-4 border-2 border-on-success border-t-transparent rounded-full animate-spin"></span>
                            <span>{isRtl ? "جاري التحقق من التحويل..." : "Verifying transfer..."}</span>
                          </span>
                        ) : (
                          <>
                            <CheckCircle className="w-4 h-4 text-on-success" />
                            <span>{isRtl ? "تأكيد وإرسال طلب الاشتراك" : "Confirm & Send Subscription"}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

            </div>
          </div>
        </div>
      )}
      {showProfileEditor && currentUser && (
        <ProfileEditor
          lang={lang}
          currentUser={currentUser}
          onUpdateProfile={(updates) => { onUpdateProfile?.(updates); setShowProfileEditor(false); }}
          onClose={() => setShowProfileEditor(false)}
        />
      )}

      {/* V20.2 — GDPR/CCPA: data privacy + legal links. */}
      {currentUser && (
        <AccountSettings
          lang={lang}
          isExporting={isExporting}
          onExportMyData={handleExportMyData}
          onDeleteAccountClick={() => { setDeleteConfirmText(''); setShowDeleteConfirm(true); }}
          onOpenLegal={onOpenLegal}
        />
      )}

      {/* V20.2 — GDPR Art. 17 confirmation dialog. The user MUST type
          DELETE in full before the deleteMyAccount callable fires —
          prevents a stray tap from triggering an irreversible action. */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-[110] bg-on-surface/80 backdrop-blur-xs flex items-center justify-center p-4" dir={isRtl ? 'rtl' : 'ltr'}>
          <div ref={deleteConfirmRef} role="alertdialog" aria-modal="true" aria-label={isRtl ? 'تأكيد حذف الحساب' : 'Confirm account deletion'} className="bg-[var(--color-surface-container-lowest)] rounded-xl max-w-md w-full p-6 border border-error/30 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-error">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="font-bold text-base">
                {isRtl ? 'تأكيد حذف الحساب' : 'Confirm account deletion'}
              </h3>
            </div>
            <div className="space-y-2 text-xs text-on-surface-variant leading-relaxed">
              <p>
                {isRtl
                  ? 'هذا الإجراء لا رجعة فيه. سيتم:'
                  : 'This action is irreversible. The following will happen:'}
              </p>
              <ul className="list-disc ps-5 space-y-1">
                <li>{isRtl ? 'حذف حساب المصادقة الخاص بك (لن تتمكن من تسجيل الدخول).' : 'Delete your Auth account (you will not be able to sign in).'}</li>
                <li>{isRtl ? 'إخفاء بياناتك الشخصية (الاسم، الهاتف، الصورة).' : 'Anonymize your PII (name, phone, photo).'}</li>
                <li>{isRtl ? 'حذف إشعاراتك ورموز أجهزتك.' : 'Delete your notifications and device tokens.'}</li>
                <li>{isRtl ? 'الاحتفاظ بسجلات المعاملات للأسباب القانونية.' : 'Retain transaction records for legal reasons.'}</li>
              </ul>
              <p className="pt-2">
                {isRtl
                  ? 'للتأكيد، اكتب كلمة DELETE بالكامل في المربع أدناه:'
                  : 'To confirm, type DELETE in full in the box below:'}
              </p>
            </div>
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              aria-label={isRtl ? 'اكتب DELETE للتأكيد' : 'Type DELETE to confirm'}
              className="w-full px-4 py-2.5 border border-error/40 rounded-xl text-sm font-mono font-semibold text-error focus:outline-none focus:ring-2 focus:ring-error/50"
              autoFocus
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}
                disabled={isDeleting}
                className="flex-1 px-4 py-2.5 bg-surface-container-high text-on-surface hover:bg-surface-container-highest border border-outline-variant rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer disabled:opacity-60"
              >
                {isRtl ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleDeleteMyAccount}
                disabled={isDeleting || deleteConfirmText !== 'DELETE'}
                className="flex-1 px-4 py-2.5 bg-error hover:bg-error/90 text-white rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isDeleting
                  ? (isRtl ? 'جارٍ الحذف...' : 'Deleting...')
                  : (isRtl ? 'حذف نهائي' : 'Delete forever')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
