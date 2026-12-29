import type React from 'react';
import { useState, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import { Upload, X, Loader2, CheckCircle, AlertCircle, ArrowRight, ArrowLeft, Camera, Sprout, Coins, MapPin, User, Phone, Megaphone, FileText, Play, Tag, ShieldCheck, Lock, Wallet, Copy, Receipt } from 'lucide-react';
import type { Product } from '../types';
import PromotionPackages from './PromotionPackages';
import MapPicker from './MapPicker';
import { uploadToCloudinary } from '../lib/cloudinary';
import { dataService } from '../lib/data-service';
import { FREE_TIER_MODE } from '../lib/free-tier-flags';
import { AD_PACKAGES } from '../mocks/seed-data';
import { createLogger } from '../lib/logger';
import { safeMediaUrl, SAFE_MEDIA_FALLBACK_SVG } from '../lib/url-safety';

const log = createLogger('AddProductView');

const DEFAULT_VODAFONE_NUMBER = '01159851977';

interface Props {
  lang: 'ar' | 'en';
  onPublish: (p: Product, requestedPackageId?: string | null, paymentInfo?: { senderPhone: string; paymentProofUrl: string } | null) => void | Promise<void>;
  onCancel: () => void;
  currentCountry: string;
  ownerId: string;
  // V70: when set (from ProfileView's "اشترك وادفع الآن" package buttons —
  // see App.tsx's pendingPackageId), opens straight onto the "إعلان ممول"
  // tab with this package pre-selected, instead of landing on the plain
  // listing-details tab and making the user re-pick the package they
  // already chose one screen ago.
  initialPackageId?: string | null;
}

type Category = 'fruits' | 'vegetables' | 'grains' | 'equipment' | 'irrigation' | 'fertilizers' | 'lands' | 'transport' | 'services' | 'others';
interface MediaItem { id: string; url: string; file: File; }

const CATS: { id: Category; ar: string; en: string; emoji: string }[] = [
  { id: 'fruits', ar: 'فواكه', en: 'Fruits', emoji: '🍊' },
  { id: 'vegetables', ar: 'خضروات', en: 'Vegetables', emoji: '🥬' },
  { id: 'grains', ar: 'حبوب', en: 'Grains', emoji: '🌾' },
  { id: 'equipment', ar: 'معدات', en: 'Equipment', emoji: '🚜' },
  { id: 'irrigation', ar: 'ري', en: 'Irrigation', emoji: '💧' },
  { id: 'fertilizers', ar: 'مبيدات', en: 'Fertilizers', emoji: '🧪' },
  { id: 'lands', ar: 'أراضي', en: 'Lands', emoji: '🏞️' },
  { id: 'transport', ar: 'نقل', en: 'Transport', emoji: '🚛' },
  { id: 'services', ar: 'خدمات', en: 'Services', emoji: '🛠️' },
  { id: 'others', ar: 'أخرى', en: 'Others', emoji: '📦' },
];

const SUBTYPES: Record<string, { id: string; ar: string; en: string; emoji: string }[]> = {
  lands: [
    { id: 'sale', ar: 'للبيع', en: 'For Sale', emoji: '💰' },
    { id: 'rent', ar: 'للإيجار', en: 'For Rent', emoji: '🔑' },
    { id: 'subdivision', ar: 'تقسيم أراضي', en: 'Subdivision', emoji: '📐' },
  ],
  transport: [
    { id: 'dabbaba', ar: 'دبابة', en: 'Heavy Truck', emoji: '🚛' },
    { id: 'shafr', ar: 'شفر', en: 'Chevrolet', emoji: '🛻' },
    { id: 'barrad', ar: 'براد', en: 'Refrigerated', emoji: '❄️' },
    { id: 'hawiya', ar: 'حوية', en: 'Container', emoji: '📦' },
  ],
  services: [
    { id: 'packaging', ar: 'فرز وتغليف', en: 'Packaging', emoji: '📦' },
    { id: 'cold_storage', ar: 'ثلاجات تبريد', en: 'Cold Storage', emoji: '❄️' },
    { id: 'factory', ar: 'تصنيع غذائي', en: 'Manufacturing', emoji: '🏭' },
    { id: 'export', ar: 'مراكز تصدير', en: 'Export', emoji: '🚢' },
    { id: 'equipment_rental', ar: 'تأجير معدات', en: 'Equipment Rental', emoji: '🚜' },
    { id: 'wanted_request', ar: 'مطلوب للشراء', en: 'Wanted to Buy', emoji: '📝' },
    { id: 'agronomist', ar: 'مهندس زراعي', en: 'Agronomist', emoji: '👨‍🌾' },
    { id: 'harvest_labor', ar: 'عمالة وحصاد', en: 'Harvest Labor', emoji: '👷' },
    { id: 'agri_inputs', ar: 'تقاوي ومستلزمات', en: 'Seeds & Inputs', emoji: '🌱' },
  ],
};

const UNITS = [{ ar: 'كجم', en: 'kg' }, { ar: 'طن', en: 'ton' }, { ar: 'قفص', en: 'crate' }, { ar: 'شكارة', en: 'bag' }, { ar: 'وحدة', en: 'unit' }, { ar: 'فدان', en: 'feddan' }];
const CUR: Record<string, { code: string; sym: string }> = {
  EG: { code: 'EGP', sym: 'ج.م' }, SA: { code: 'SAR', sym: 'ر.س' }, AE: { code: 'AED', sym: 'د.إ' }, US: { code: 'USD', sym: '$' },
};

function L({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return <label htmlFor={htmlFor} className="block text-xs font-semibold text-on-surface mb-1.5">{children}</label>;
}
function E({ msg }: { msg?: string }) {
  // V21 Phase 21 — role="alert" so screen readers announce field-level
  // validation errors the moment they appear (e.g. when a user submits
  // with an empty title).
  return msg ? <p role="alert" className="mt-1.5 text-xs font-medium text-error flex items-center gap-1"><AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />{msg}</p> : null;
}
function Sec({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="bg-surface border border-outline-variant rounded-2xl p-3 sm:p-5 shadow-sm">
      <h3 className="font-sans text-base font-bold text-on-surface flex items-center gap-2 mb-4">{icon}{title}</h3>
      {children}
    </section>
  );
}

function compress(file: File, maxW = 1200, q = 0.82): Promise<File> {
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, maxW / img.width);
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        const ctx = c.getContext('2d');
        if (!ctx) return res(file);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => {
          if (!b) return res(file);
          const nf = new File([b], file.name.replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' });
          res(nf.size < file.size ? nf : file);
        }, 'image/webp', q);
      };
      img.onerror = () => res(file);
      img.src = r.result as string;
    };
    r.onerror = () => res(file);
    r.readAsDataURL(file);
  });
}

const hasCloud = true;

export default function AddProductView({ lang, onPublish, onCancel, currentCountry, ownerId, initialPackageId }: Props) {
  const rtl = lang === 'ar';
  const [viewTab, setViewTab] = useState<'product' | 'promo'>(initialPackageId ? 'promo' : 'product');
  const [selectedPackage, setSelectedPackage] = useState<string | null>(initialPackageId ?? null);
  const [f, setF] = useState({ title: '', category: 'fruits' as Category, listingType: '', price: '', unit: 'كجم', quantityAvailable: '', location: '', description: '', farmerName: '', phone: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [images, setImages] = useState<MediaItem[]>([]);
  const [video, setVideo] = useState<MediaItem | null>(null);
  const [mediaErr, setMediaErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [prog, setProg] = useState<{ c: number; t: number; p: number } | null>(null);
  const [landLat, setLandLat] = useState<number | null>(null);
  const [landLng, setLandLng] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<MediaItem[]>([]);
  const videoRef = useRef<MediaItem | null>(null);
  imagesRef.current = images;
  videoRef.current = video;

  // Payment fields for the "إعلان ممول" tab — only required when a package
  // is selected. Vodafone Cash number is live-synced (config/paymentSettings)
  // same as ProfileView's promotion flow, so an admin update reaches this
  // screen too.
  const [vodafoneNumber, setVodafoneNumber] = useState(DEFAULT_VODAFONE_NUMBER);
  const [senderPhone, setSenderPhone] = useState('');
  const [receipt, setReceipt] = useState<{ url: string; file: File } | null>(null);
  const receiptRef = useRef<{ url: string; file: File } | null>(null);
  receiptRef.current = receipt;
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const unsubscribe = dataService.subscribeToPaymentNumber(DEFAULT_VODAFONE_NUMBER, setVodafoneNumber);
    return unsubscribe;
  }, []);

  useEffect(() => () => {
    imagesRef.current.forEach((i) => URL.revokeObjectURL(i.url));
    if (videoRef.current) URL.revokeObjectURL(videoRef.current.url);
    if (receiptRef.current) URL.revokeObjectURL(receiptRef.current.url);
  }, []);

  const set = (k: keyof typeof f, v: string) => { setF((p) => ({ ...p, [k]: v })); setErrs((p) => { const n = { ...p }; delete n[k]; return n; }); };

  const handleCopyVodafoneNumber = () => {
    navigator.clipboard?.writeText(vodafoneNumber).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => { /* clipboard unavailable — non-fatal */ });
  };

  const onPickReceipt = (file: File | undefined) => {
    if (!file) return;
    if (receiptRef.current) URL.revokeObjectURL(receiptRef.current.url);
    setReceipt({ url: URL.createObjectURL(file), file });
    setErrs((p) => { const n = { ...p }; delete n.paymentReceipt; return n; });
  };

  const pickCategory = (id: Category) => {
    setF((p) => ({ ...p, category: id, listingType: '' }));
    setErrs((p) => { const n = { ...p }; delete n.category; delete n.listingType; return n; });
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (f.title.trim().length < 3) e.title = 'العنوان مطلوب (3 أحرف على الأقل)';
    if (SUBTYPES[f.category] && !f.listingType) e.listingType = 'اختر نوع الإعلان';
    if (f.location.trim().length < 3) e.location = 'الموقع مطلوب';
    if (f.description.trim().length < 10) e.description = 'الوصف مطلوب (10 أحرف على الأقل)';
    if (f.farmerName.trim().length < 2) e.farmerName = 'اسم المزارع مطلوب';
    // V20.1: validate phone FORMAT, not just length. A phone like
    // "javascript:alert(1)" passed length>=8 in V20; defense-in-depth
    // requires the digits-only (with optional + and separators) pattern.
    const phoneClean = f.phone.replace(/[\s-]/g, '');
    if (!/^\+?\d{8,20}$/.test(phoneClean)) {
      e.phone = 'رقم هاتف غير صالح (8-20 رقمًا)';
    }
    // V20.1: validate price + quantity ranges — defense-in-depth against
    // negative / NaN / astronomical values that the server now also rejects.
    if (f.price.trim()) {
      const priceNum = Number(f.price);
      if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 1e9) {
        e.price = 'السعر غير صالح';
      }
    }
    const qtyNum = Number(f.quantityAvailable);
    if (!Number.isFinite(qtyNum) || qtyNum < 0 || qtyNum > 1e9) {
      e.quantityAvailable = 'الكمية غير صالحة';
    }
    setErrs(e);
    return Object.keys(e).length === 0;
  };

  const validatePayment = () => {
    if (!selectedPackage) return true;
    const e: Record<string, string> = {};
    const phoneClean = senderPhone.replace(/[\s-]/g, '');
    if (!/^\+?\d{8,20}$/.test(phoneClean)) {
      e.paymentSenderPhone = rtl ? 'رقم المحفظة غير صالح' : 'Invalid wallet number';
    }
    if (!receipt) {
      e.paymentReceipt = rtl ? 'يرجى إرفاق صورة إيصال التحويل' : 'Please attach a photo of the transfer receipt';
    }
    if (Object.keys(e).length) { setErrs((p) => ({ ...p, ...e })); return false; }
    return true;
  };

  // Firestore rule caps a product to 10 images (see firestore.rules) — enforce
  // the same limit client-side, or a user picking e.g. 15 photos would compress
  // and upload all of them to Cloudinary only to have the whole submit rejected
  // server-side afterwards.
  const MAX_PRODUCT_IMAGES = 10;

  const addMedia = async (files: FileList | File[]) => {
    setMediaErr(null); setBusy(true);
    // AUDIT FIX: setBusy(false) used to sit only at the end of the happy
    // path. compress() itself never rejects (every internal error path
    // resolves with the original file), so this couldn't fire in
    // practice — but it's still the correct defensive shape: any future
    // change inside this loop that throws must not leave the "جاري
    // معالجة الوسائط..." spinner stuck forever with no way to recover
    // short of a page reload. try/finally guarantees setBusy(false) runs
    // on every path, and the catch surfaces a real error to the user
    // instead of silently swallowing it (this is also what makes
    // `void addMedia(...)` at the call sites safe — see App/onDrop/onChange).
    try {
      const imgBatch: MediaItem[] = [];
      let newVideo: MediaItem | null = null;
      const remainingSlots = MAX_PRODUCT_IMAGES - images.length;
      let overflow = false;
      for (const file of Array.from(files)) {
        if (file.type.startsWith('image/')) {
          if (imgBatch.length >= remainingSlots) { overflow = true; continue; }
          const c = await compress(file);
          imgBatch.push({ id: `${Date.now()}-${Math.random()}`, url: URL.createObjectURL(c), file: c });
        } else if (file.type.startsWith('video/')) {
          if (videoRef.current) URL.revokeObjectURL(videoRef.current.url);
          newVideo = { id: `${Date.now()}-${Math.random()}`, url: URL.createObjectURL(file), file };
        } else {
          setMediaErr('⚠️ يُسمح بالصور والفيديوهات فقط');
        }
      }
      if (imgBatch.length) setImages((p) => [...p, ...imgBatch]);
      if (newVideo) setVideo(newVideo);
      if (overflow) setMediaErr(rtl ? `⚠️ الحد الأقصى ${MAX_PRODUCT_IMAGES} صور لكل إعلان` : `⚠️ Max ${MAX_PRODUCT_IMAGES} images per listing`);
    } catch (err) {
      log.error('addMedia failed', err instanceof Error ? err : undefined);
      setMediaErr(rtl ? '⚠️ تعذّرت معالجة أحد الملفات، حاول مرة أخرى' : '⚠️ Could not process one of the files, please try again');
    } finally {
      setBusy(false);
    }
  };

  const rmImg = (id: string) => setImages((p) => { const i = p.find((x) => x.id === id); if (i) URL.revokeObjectURL(i.url); return p.filter((x) => x.id !== id); });
  const rmVideo = () => setVideo((v) => { if (v) URL.revokeObjectURL(v.url); return null; });

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSendErr(null);
    if (!validate()) { setViewTab('product'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    // FREE_TIER_MODE (Spark): signed Cloudinary uploads need a Cloud Function that cannot be
    // deployed without Blaze, so media cannot be required there or no listing could ever be
    // published. With Blaze (FREE_TIER_MODE=false) at least one photo/video is required again.
    if (!FREE_TIER_MODE && images.length === 0 && !video) { setMediaErr('⚠️ أضف صورة أو فيديو على الأقل'); setViewTab('product'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (!validatePayment()) { setViewTab('promo'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    setSending(true);
    try {
      let urls = images.map((i) => i.url);
      let vUrl = video?.url;
      let paymentProofUrl: string | undefined;
      if (hasCloud) {
        const total = images.length + (video ? 1 : 0) + (selectedPackage && receipt ? 1 : 0);
        let done = 0;
        urls = [];
        for (const img of images) {
          setProg({ c: done + 1, t: total, p: 0 });
          urls.push(await uploadToCloudinary(img.file, `teronk/products/${ownerId}`, 'productImage', 'image', (p) => setProg({ c: done + 1, t: total, p })));
          done++;
        }
        if (video) {
          setProg({ c: done + 1, t: total, p: 0 });
          vUrl = await uploadToCloudinary(video.file, `teronk/products/${ownerId}`, 'productVideo', 'video', (p) => setProg({ c: done + 1, t: total, p }));
          done++;
        }
        if (selectedPackage && receipt) {
          setProg({ c: done + 1, t: total, p: 0 });
          paymentProofUrl = await uploadToCloudinary(receipt.file, `teronk/promotion-receipts/${ownerId}`, 'receiptImage', 'image', (p) => setProg({ c: done + 1, t: total, p }));
        }
      }
      const cur = CUR[currentCountry] || { code: 'USD', sym: '$' };
      const uEn = UNITS.find((u) => u.ar === f.unit)?.en || f.unit;
      // Firestore rules require isFeatured/isPromoted to be false at creation —
      // only an admin can flip them (see firestore.rules touchesPaidFields()).
      // A promotion package choice here is just a *request* the admin approves
      // from the Admin Panel after payment is confirmed.
      const today = new Date();
      await onPublish({
        id: `prod-${Date.now()}`, ownerId, title: f.title, titleEn: f.title, category: f.category,
        listingType: f.listingType || undefined,
        // Empty price used to be silently stored as 0 (identical to "free").
        // omit the field entirely when left blank so the UI can render
        // "Contact for price" instead — the Firestore rule now accepts a
        // missing/null price too.
        price: f.price.trim() ? Number(f.price) : null,
        unit: `${cur.sym} / ${f.unit}`, unitEn: `${cur.code} / ${uEn}`,
        location: f.location, locationEn: f.location, rating: 0, reviewsCount: 0,
        farmerName: f.farmerName, farmerRating: 0, farmerReviewsCount: 0,
        quantityAvailable: Number(f.quantityAvailable) || 0, quantityUnit: f.unit, quantityUnitEn: uEn,
        harvestDate: today.toLocaleDateString('ar-EG'), harvestDateEn: today.toLocaleDateString('en-US'),
        description: f.description, descriptionEn: f.description,
        images: urls, videoUrl: vUrl, countryCode: currentCountry, currency: cur.code,
        phone: f.phone,
        lat: landLat ?? undefined, lng: landLng ?? undefined,
        isFeatured: false, isPromoted: false,
      } as Product, selectedPackage, selectedPackage && paymentProofUrl ? { senderPhone, paymentProofUrl } : null);
    } catch (err) {
      setSendErr(err instanceof Error ? '❌ ' + err.message : 'حدث خطأ أثناء النشر. حاول مرة أخرى.');
      log.error('publishProduct failed', err instanceof Error ? err : undefined);
    } finally {
      setSending(false); setProg(null);
    }
  };

  const cls = (k: string) => `w-full bg-surface border rounded-xl px-3.5 py-2.5 text-sm text-on-surface outline-none transition-all focus:ring-4 ${errs[k] ? 'border-error focus:ring-error/10' : 'border-outline-variant focus:border-primary focus:ring-primary/10'}`;
  const selectedPackagePrice = AD_PACKAGES.find((p) => p.id === selectedPackage)?.price ?? '';

  return (
    <form onSubmit={submit} className="max-w-3xl mx-auto space-y-3 sm:space-y-6 pb-6 sm:pb-0">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onCancel} aria-label={rtl ? 'رجوع' : 'Back'} className="w-10 h-10 rounded-full bg-surface border border-outline-variant flex items-center justify-center text-on-surface-variant hover:text-primary transition-all">
          {rtl ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
        </button>
        <div>
          <h2 className="font-sans text-2xl font-extrabold text-on-surface">{rtl ? 'أضف إعلانك 🌾' : 'Add your listing 🌾'}</h2>
          <p className="text-xs text-on-surface-variant mt-0.5">{rtl ? 'املأ البيانات واعرض محصولك على آلاف المشترين' : 'Fill in the details to reach thousands of buyers'}</p>
        </div>
      </div>

      <div className="flex gap-2 bg-surface-container-low p-1.5 rounded-2xl">
        <button type="button" onClick={() => setViewTab('product')} className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-all ${viewTab === 'product' ? 'bg-surface text-primary shadow-sm' : 'text-on-surface-variant hover:text-primary'}`}>
          <FileText className="w-4 h-4" />{rtl ? 'بيانات الإعلان' : 'Listing Details'}
        </button>
        <button type="button" onClick={() => setViewTab('promo')} className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-all ${viewTab === 'promo' ? 'bg-surface text-primary shadow-sm' : 'text-on-surface-variant hover:text-primary'}`}>
          <Megaphone className="w-4 h-4" />{rtl ? 'إعلان ممول' : 'Sponsored Ad'}
          {selectedPackage && <span className="w-2 h-2 rounded-full bg-tertiary" />}
        </button>
      </div>

      {viewTab === 'product' && (
        <>
          <Sec icon={<Camera className="w-4 h-4 text-primary" />} title={rtl ? 'صور وفيديو المنتج' : 'Product photos & video'}>
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files?.length) void addMedia(e.dataTransfer.files); }}
              onClick={() => fileRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-3 sm:p-6 text-center cursor-pointer transition-all ${drag ? 'border-primary bg-primary-container/40' : 'border-outline-variant bg-surface-container-low/50 hover:border-primary/50'}`}
            >
              <input ref={fileRef} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { if (e.target.files) void addMedia(e.target.files); e.target.value = ''; }} />
              {busy ? (
                <div className="flex flex-col items-center gap-2"><Loader2 className="w-8 h-8 text-primary animate-spin" /><p className="text-sm font-medium text-on-surface">{rtl ? 'جاري معالجة الوسائط...' : 'Processing media...'}</p></div>
              ) : (
                <>
                  <div className="w-14 h-14 rounded-full bg-primary-container text-primary flex items-center justify-center mx-auto mb-3"><Upload className="w-6 h-6" /></div>
                  <p className="text-sm font-semibold text-on-surface">{rtl ? 'اسحب الصور والفيديوهات هنا أو اضغط للاختيار' : 'Drag photos & videos here or click to browse'}</p>
                  <p className="text-xs text-on-surface-variant mt-1">{rtl ? `صور (JPG / PNG / WebP) + فيديو (MP4 / MOV) — حتى ${MAX_PRODUCT_IMAGES} صور لكل إعلان` : `Photos (JPG / PNG / WebP) + Video (MP4 / MOV) — up to ${MAX_PRODUCT_IMAGES} photos per listing`}</p>
                </>
              )}
            </div>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { if (e.target.files) void addMedia(e.target.files); e.target.value = ''; }} />
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="w-full mt-2.5 flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-dashed border-primary/40 text-primary text-sm font-semibold hover:bg-primary-container/30 transition-all"
            >
              <Camera className="w-4 h-4" />{rtl ? 'التقط صورة المنتج بالكاميرا' : 'Take a photo with the camera'}
            </button>
            <E msg={mediaErr || undefined} />
            {(images.length > 0 || video) && (
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 sm:gap-2.5 mt-4">
                {images.map((img, i) => (
                  <div key={img.id} className="relative group aspect-square rounded-lg overflow-hidden border border-outline-variant">
                    <img src={safeMediaUrl(img.url) || SAFE_MEDIA_FALLBACK_SVG} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                    {i === 0 && <span className="absolute bottom-1 start-1 bg-primary text-on-primary text-3xs font-semibold px-1.5 py-0.5 rounded">{rtl ? 'رئيسية' : 'Main'}</span>}
                    <button type="button" onClick={() => rmImg(img.id)} aria-label={rtl ? 'حذف الصورة' : 'Remove image'} className="absolute top-1 end-1 w-6 h-6 rounded-full bg-error text-on-error flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"><X className="w-3.5 h-3.5" aria-hidden="true" /></button>
                  </div>
                ))}
                {video && (
                  <div className="relative group aspect-square rounded-lg overflow-hidden border-2 border-tertiary">
                    <video src={video.url} className="w-full h-full object-cover" muted playsInline />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/25 pointer-events-none">
                      <span className="w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center"><Play className="w-5 h-5 fill-current ms-0.5" /></span>
                    </div>
                    <span className="absolute bottom-1 start-1 bg-tertiary text-on-tertiary-container text-3xs font-semibold px-1.5 py-0.5 rounded">{rtl ? 'فيديو' : 'Video'}</span>
                    <button type="button" onClick={rmVideo} aria-label={rtl ? 'حذف الفيديو' : 'Remove video'} className="absolute top-1 end-1 w-6 h-6 rounded-full bg-error text-on-error flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"><X className="w-3.5 h-3.5" aria-hidden="true" /></button>
                  </div>
                )}
              </div>
            )}
          </Sec>

          <Sec icon={<Sprout className="w-4 h-4 text-primary" />} title={rtl ? 'تفاصيل المنتج' : 'Product details'}>
            <div>
              <L htmlFor="product-title">{rtl ? 'اسم المنتج *' : 'Product name *'}</L>
              <input id="product-title" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder={rtl ? 'مثال: برتقال صيفي فرز أول' : 'e.g. Valencia Oranges'} className={cls('title')} />
              <E msg={errs.title} />
            </div>
            <div className="mt-4">
              <L>{rtl ? 'التصنيف *' : 'Category *'}</L>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {CATS.map((c) => (
                  <button key={c.id} type="button" onClick={() => pickCategory(c.id)} className={`flex flex-col items-center gap-1 px-1 py-2.5 rounded-xl border-2 transition-all ${f.category === c.id ? 'border-primary bg-primary-container/60 scale-[1.04]' : 'border-outline-variant hover:border-primary/40'}`}>
                    <span className="text-xl leading-none">{c.emoji}</span>
                    <span className={`text-3xs font-medium ${f.category === c.id ? 'text-primary' : 'text-on-surface-variant'}`}>{rtl ? c.ar : c.en}</span>
                  </button>
                ))}
              </div>
            </div>

            {SUBTYPES[f.category] && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-4 overflow-hidden">
                <L><span className="flex items-center gap-1.5"><Tag className="w-3.5 h-3.5 text-primary" />{rtl ? 'نوع الإعلان *' : 'Listing type *'}</span></L>
                <div className="flex flex-wrap gap-2">
                  {(SUBTYPES[f.category] ?? []).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => set('listingType', st.id)}
                      className={`flex items-center gap-1.5 px-4 py-2.5 rounded-full border-2 text-xs font-semibold transition-all active:scale-95 ${
                        f.listingType === st.id
                          ? 'border-primary bg-primary text-on-primary shadow-sm scale-[1.03]'
                          : 'border-outline-variant bg-surface text-on-surface-variant hover:border-primary/50'
                      }`}
                    >
                      <span className="text-base leading-none">{st.emoji}</span>
                      {rtl ? st.ar : st.en}
                    </button>
                  ))}
                </div>
                <E msg={errs.listingType} />
              </motion.div>
            )}

            <div className="mt-4">
              <L htmlFor="product-description">{rtl ? 'الوصف *' : 'Description *'}</L>
              <textarea id="product-description" value={f.description} onChange={(e) => set('description', e.target.value)} rows={3} placeholder={rtl ? 'اكتب وصفاً تفصيلياً للمنتج...' : 'Describe your product...'} className={cls('description')} />
              <E msg={errs.description} />
            </div>
          </Sec>

          <Sec icon={<MapPin className="w-4 h-4 text-primary" />} title={rtl ? 'الموقع على الخريطة (اختياري) 🗺️' : 'Location on the map (optional) 🗺️'}>
            <MapPicker lang={lang} lat={landLat} lng={landLng} onSelect={(la, ln) => { setLandLat(la); setLandLng(ln); }} />
          </Sec>

          <Sec icon={<Coins className="w-4 h-4 text-primary" />} title={rtl ? 'التسعير والكمية (اختياري)' : 'Pricing & quantity (optional)'}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
              <div><L htmlFor="product-price">{rtl ? 'السعر' : 'Price'}</L><input id="product-price" type="number" step="0.01" value={f.price} onChange={(e) => set('price', e.target.value)} placeholder="0.00" className={cls('price')} /></div>
              <div><L htmlFor="product-unit">{rtl ? 'الوحدة' : 'Unit'}</L><select id="product-unit" value={f.unit} onChange={(e) => set('unit', e.target.value)} className={cls('unit')}>{UNITS.map((u) => <option key={u.en} value={u.ar}>{rtl ? u.ar : u.en}</option>)}</select></div>
              <div><L htmlFor="product-quantity">{rtl ? 'الكمية' : 'Quantity'}</L><input id="product-quantity" type="number" value={f.quantityAvailable} onChange={(e) => set('quantityAvailable', e.target.value)} placeholder="0" className={cls('quantityAvailable')} /></div>
            </div>
            <p className="text-xs text-on-surface-variant mt-3 font-semibold">
              {rtl ? '💡 السعر والكمية اختياريين — تقدر تسيبهم فاضيين والتفاوض بيكون عبر التواصل' : '💡 Price & quantity are optional — buyers can negotiate via contact'}
            </p>
          </Sec>

          <Sec icon={<User className="w-4 h-4 text-primary" />} title={rtl ? 'الموقع والتواصل' : 'Location & contact'}>
            <div>
              <L htmlFor="product-location">{rtl ? 'الموقع *' : 'Location *'}</L>
              <input id="product-location" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder={rtl ? 'مثال: المنوفية' : 'e.g. Menofia'} className={cls('location')} />
              <E msg={errs.location} />
            </div>
            <div className="mt-4">
              <L htmlFor="product-farmer-name">{rtl ? 'اسم المزارع / البائع *' : 'Farmer / seller name *'}</L>
              <div className="relative">
                <User className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-variant ${rtl ? 'right-3.5' : 'left-3.5'}`} />
                <input id="product-farmer-name" value={f.farmerName} onChange={(e) => set('farmerName', e.target.value)} className={`${cls('farmerName')} ${rtl ? 'pr-10' : 'pl-10'}`} />
              </div>
              <E msg={errs.farmerName} />
            </div>
            <div className="mt-4">
              <L htmlFor="product-phone">{rtl ? 'رقم الهاتف للتواصل *' : 'Contact phone *'}</L>
              <div className="relative">
                <Phone className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-variant ${rtl ? 'right-3.5' : 'left-3.5'}`} />
                <input id="product-phone" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder={rtl ? 'مثال: 01012345678' : 'e.g. 01012345678'} className={`${cls('phone')} ${rtl ? 'pr-10' : 'pl-10'}`} dir="ltr" />
              </div>
              <E msg={errs.phone} />
              <p className="text-xs text-on-surface-variant mt-2 font-semibold">
                {rtl ? '📞 الرقم ده هيظهر للمشترين عشان يتواصلوا معاك (مكالمة + شات)' : '📞 Buyers will use this number to reach you (call + chat)'}
              </p>
            </div>
          </Sec>
        </>
      )}

      {viewTab === 'promo' && (
        <>
          <PromotionPackages selectedPackage={selectedPackage} onSelectPackage={setSelectedPackage} />

          {selectedPackage && (
            <Sec icon={<ShieldCheck className="w-4 h-4 text-primary" />} title={rtl ? 'الدفع' : 'Payment'}>
              <div className="space-y-4 bg-surface-container-high p-5 rounded-xl border border-outline-variant shadow-sm text-on-surface" dir={rtl ? 'rtl' : 'ltr'}>
                <div className="flex items-center justify-between border-b border-outline-variant/80 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-success-bg/10 border border-success-light/20 flex items-center justify-center text-success-light">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-on-surface block">
                        {rtl ? `بوابة الدفع العالمية المشفرة (${selectedPackagePrice} ج.م)` : `Global Encrypted Gateway (${selectedPackagePrice} EGP)`}
                      </span>
                      <span className="text-3xs text-success-light font-medium flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        <span>{rtl ? 'تشفير آمن' : 'Secure Transaction'}</span>
                      </span>
                    </div>
                  </div>
                  <span className="text-3xs font-semibold text-on-surface-variant bg-surface-container px-2 py-1 rounded-full">{rtl ? 'قيد المراجعة بعد الإرسال' : 'Reviewed after submission'}</span>
                </div>

                <div className="bg-surface-container-low border border-outline-variant rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-on-surface">
                    <Wallet className="w-4 h-4 text-primary" />
                    <span>{rtl ? 'المحفظة المعتمدة لفودافون كاش' : 'Official Vodafone Cash Wallet'}</span>
                    <span className="text-3xs text-success-light font-medium">{rtl ? 'حساب موثق رسمي' : 'Verified official account'}</span>
                  </div>
                  <div className="flex items-center justify-between bg-surface rounded-lg px-3 py-2 border border-outline-variant">
                    <span className="font-mono text-sm font-bold text-on-surface" dir="ltr">{vodafoneNumber}</span>
                    <button type="button" onClick={handleCopyVodafoneNumber} className="flex items-center gap-1 text-3xs font-semibold text-primary hover:opacity-80">
                      <Copy className="w-3.5 h-3.5" />{copied ? (rtl ? 'تم النسخ!' : 'Copied!') : (rtl ? 'نسخ الرقم' : 'Copy number')}
                    </button>
                  </div>
                  <p className="text-3xs text-on-surface-variant leading-relaxed">
                    {rtl
                      ? `يرجى تحويل مبلغ ${selectedPackagePrice} ج.م إلى الرقم أعلاه، ثم أدخل رقم محفظتك وأرفق صورة الإيصال.`
                      : `Please transfer ${selectedPackagePrice} EGP to the number above, then enter your wallet number and attach the receipt.`}
                  </p>
                </div>

                <div>
                  <L htmlFor="payment-sender-phone">{rtl ? 'رقم الموبايل المحوّل منه (رقم حسابك):' : 'Sender phone number:'}</L>
                  <div className="relative">
                    <Phone className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-variant ${rtl ? 'right-3.5' : 'left-3.5'}`} />
                    <input id="payment-sender-phone" type="tel" value={senderPhone} onChange={(e) => { setSenderPhone(e.target.value); setErrs((p) => { const n = { ...p }; delete n.paymentSenderPhone; return n; }); }} placeholder={rtl ? 'مثال: 01012345678' : 'e.g. 01012345678'} className={`${cls('paymentSenderPhone')} ${rtl ? 'pr-10' : 'pl-10'}`} dir="ltr" />
                  </div>
                  <E msg={errs.paymentSenderPhone} />
                </div>

                <div>
                  <L>{rtl ? 'مطلوب لمراجعة الطلب — إرفاق صورة إيصال التحويل 📸' : 'Required for review — attach a photo of the transfer receipt 📸'}</L>
                  <input
                    type="file"
                    id="payment-receipt-input"
                    accept="image/*"
                    hidden
                    onChange={(e) => onPickReceipt(e.target.files?.[0])}
                  />
                  {receipt ? (
                    <div className="relative rounded-xl overflow-hidden border border-outline-variant bg-on-surface flex flex-col items-center justify-center max-h-[180px] group">
                      <img src={receipt.url} alt="" className="w-full max-h-[140px] object-contain" />
                      <div className="w-full bg-on-surface/95 p-1.5 px-3 flex items-center justify-between text-white text-3xs font-medium">
                        <span className="truncate max-w-[80%]">{receipt.file.name}</span>
                        <button type="button" onClick={() => { if (receipt) URL.revokeObjectURL(receipt.url); setReceipt(null); }} className="text-error hover:text-error/70 font-bold flex items-center gap-0.5">
                          <X className="w-3.5 h-3.5" /><span>{rtl ? 'حذف' : 'Remove'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label htmlFor="payment-receipt-input" className={`border-2 border-dashed rounded-xl p-5 flex flex-col items-center justify-center gap-1.5 cursor-pointer text-center transition-colors ${errs.paymentReceipt ? 'border-error' : 'border-outline-variant hover:border-primary/50'} bg-surface-container-lowest`}>
                      <Receipt className="w-6 h-6 text-outline" />
                      <span className="text-xs font-medium text-on-surface-variant">{rtl ? 'اضغط هنا لاختيار صورة إيصال التحويل' : 'Click to choose the receipt photo'}</span>
                      <span className="text-3xs text-outline font-semibold">{rtl ? 'التقط صورة للشاشة أو اختر الإيصال من الاستوديو' : 'Take a screenshot or pick from your gallery'}</span>
                    </label>
                  )}
                  <E msg={errs.paymentReceipt} />
                </div>
              </div>
            </Sec>
          )}
        </>
      )}

      {prog && (
        <div className="bg-surface border border-outline-variant rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-on-surface flex items-center gap-2"><Upload className="w-4 h-4 text-primary" />{rtl ? `جاري رفع الوسائط (${prog.c}/${prog.t})` : `Uploading media (${prog.c}/${prog.t})`}</span>
            <span className="text-xs font-semibold text-primary">{prog.p}%</span>
          </div>
          <div className="w-full h-2.5 bg-surface-container rounded-full overflow-hidden">
            <motion.div className="h-full bg-gradient-to-l from-primary to-secondary rounded-full" animate={{ width: `${prog.p}%` }} transition={{ duration: 0.2 }} />
          </div>
        </div>
      )}

      {sendErr && <div role="alert" className="flex items-center gap-2 bg-error/10 border border-error/30 text-error text-sm font-medium rounded-xl px-4 py-3"><AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />{sendErr}</div>}

      <div className="flex items-center gap-3 pb-8">
        <button type="submit" disabled={sending} className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-l from-primary to-secondary text-on-primary font-semibold text-sm py-2.5 sm:py-3.5 rounded-xl shadow-md disabled:opacity-60 transition-all">
          {sending ? (<><Loader2 className="w-4 h-4 animate-spin" />{prog ? (rtl ? 'جاري الرفع...' : 'Uploading...') : (rtl ? 'جاري النشر...' : 'Publishing...')}</>) : (<><CheckCircle className="w-4 h-4" />{selectedPackage ? (rtl ? 'نشر إعلان ممول' : 'Publish Sponsored Ad') : (rtl ? 'نشر الإعلان' : 'Publish listing')}</>)}
        </button>
        <button type="button" onClick={onCancel} className="px-5 py-2.5 sm:px-6 sm:py-3.5 rounded-xl border border-outline-variant bg-surface text-on-surface-variant font-medium text-sm hover:text-error transition-all">{rtl ? 'إلغاء' : 'Cancel'}</button>
      </div>
    </form>
  );
}
// === END ===