import { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Camera, Loader2, Check, User, Globe, Moon, Sun } from 'lucide-react';
import type { UserData } from '../types';
import { uploadToCloudinary } from '../lib/cloudinary';
// V21 Phase 21 — focus trap on the profile-editor modal.
import { useFocusTrap } from '../hooks/use-focus-trap';
import { useLocale, LOCALE_CONFIGS, type Locale } from '../lib/i18n';

// V70 AUDIT FIX (honest product claims): the switcher previously listed
// all 9 locales, but ~95% of UI strings use hardcoded ar/en ternaries
// (only 35 t() calls exist), and App collapses every non-ar locale to
// 'en'. Advertising fr/tr/es/de/pt/hi/zh produced an app that is 95%
// English after picking them. The dictionaries stay in place (156/156
// keys complete) for future full migration — but the switcher now offers
// ONLY the two locales that actually render a genuinely localized UI.
// If a locale is ever fully migrated, add its code back here.
const AVAILABLE_UI_LOCALES: Locale[] = ['ar', 'en'];
import { useDarkMode } from '../hooks/use-dark-mode';

import { createLogger } from '../lib/logger';
import { isSafeMediaUrl } from '../lib/url-safety';
const log = createLogger('ProfileEditor');

interface Props {
  lang: 'ar' | 'en';
  currentUser: UserData;
  onUpdateProfile: (updates: { name?: string; avatar?: string }) => void;
  onClose: () => void;
}


export default function ProfileEditor({ lang, currentUser, onUpdateProfile, onClose }: Props) {
  const isRtl = lang === 'ar';
  const [name, setName] = useState(currentUser?.name || '');
  const [avatar, setAvatar] = useState(currentUser?.avatar || '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // V21 Phase 21 — focus trap on the profile-editor panel.
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  // نُقل هنا من الهيدر — زر تبديل اللغة العائم كان في الأعلى، دلوقتي
  // جزء من تعديل الملف الشخصي.
  const { locale, setLocale } = useLocale();
  const [showLocaleMenu, setShowLocaleMenu] = useState(false);

  // AUDIT FIX: نُقل هنا من زر عائم في الصفحة الرئيسية (App.tsx) — نفس
  // مبدأ نقل زر اللغة فوق. useDarkMode() بيتزامن تلقائيًا مع أي نسخة
  // تانية من الهوك (زي اختصار Alt+T) عن طريق حدث مشترك — التفاصيل في
  // src/hooks/use-dark-mode.ts.
  const { darkMode, toggleDarkMode } = useDarkMode();

  const uploadPhoto = async (file: File) => {
    setUploading(true);
    try {
      const url = await uploadToCloudinary(file, `teronk/avatars/${currentUser.uid}`, 'avatarImage', 'image');
      setAvatar(url);
    } catch (e) {
      log.error('Upload error:', e);
    } finally {
      setUploading(false);
    }
  };

  // BUG FIX: `avatar` state is seeded from `currentUser.avatar`, which for
  // any Google-signed-in user who never uploaded their own photo is a
  // googleusercontent.com URL (see firebase/auth.ts). handleSave used to
  // resend that same value on every save — including a name-only edit —
  // and dataService.updateUserProfile rejects any non-Cloudinary avatar
  // (by design, to block arbitrary/XSS-able URLs). Net effect: Google
  // users could never save their profile at all. Fix: only send `avatar`
  // when it's actually a Cloudinary URL (a real upload happened) or was
  // explicitly cleared to '' — otherwise omit it so the existing value
  // (Google photo or prior Cloudinary avatar) is left untouched.
  const handleSave = () => {
    setSaving(true);
    const avatarUpdate = avatar === ''
      ? ''
      : isSafeMediaUrl(avatar)
        ? avatar
        : undefined;
    onUpdateProfile({ name: name.trim() || currentUser?.name, avatar: avatarUpdate });
    setTimeout(() => { setSaving(false); onClose(); }, 400);
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <motion.div
        ref={panelRef}
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="bg-[var(--color-surface-container-lowest)] rounded-2xl max-w-sm w-full p-6 space-y-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={isRtl ? 'تعديل الملف الشخصي' : 'Edit Profile'}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-sans font-bold text-lg text-primary">{isRtl ? 'تعديل الملف الشخصي ✏️' : 'Edit Profile ✏️'}</h3>
          <button onClick={onClose} aria-label={isRtl ? 'إغلاق' : 'Close'} className="w-8 h-8 rounded-full bg-surface-container-low flex items-center justify-center text-on-surface-variant hover:text-error transition-colors">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <div className="relative">
            <div className="w-24 h-24 rounded-full bg-primary-container flex items-center justify-center overflow-hidden border-4 border-primary/20 shadow-md">
              {avatar && isSafeMediaUrl(avatar) ? <img src={avatar} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" loading="lazy" decoding="async" /> : <User className="w-10 h-10 text-primary" />}
            </div>
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label={isRtl ? 'تغيير الصورة الشخصية' : 'Change profile photo'}
              className="absolute bottom-0 end-0 w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center shadow-md hover:scale-110 active:scale-95 transition-transform disabled:opacity-60"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Camera className="w-4 h-4" aria-hidden="true" />}
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPhoto(f); e.target.value = ''; }} />
          </div>
          <p className="text-xs text-on-surface-variant font-semibold">{isRtl ? 'اضغط الكاميرا لتغيير صورتك الشخصية' : 'Tap camera to change your photo'}</p>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-on-surface">{isRtl ? 'الاسم الظاهر' : 'Display Name'}</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-surface-container-low border border-outline-variant rounded-xl px-4 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all"
            placeholder={isRtl ? 'اسمك...' : 'Your name...'}
          />
        </div>

        {/* تعديل اللغة — كانت زر عائم في الهيدر، دلوقتي هنا */}
        <div className="space-y-1.5 relative">
          <label className="text-xs font-medium text-on-surface">{isRtl ? 'تعديل اللغة' : 'Language'}</label>
          <button
            type="button"
            onClick={() => setShowLocaleMenu(v => !v)}
            aria-haspopup="menu"
            aria-expanded={showLocaleMenu}
            className="w-full flex items-center justify-between gap-2 bg-surface-container-low border border-outline-variant rounded-xl px-4 py-2.5 text-sm hover:bg-surface-container transition-colors"
          >
            <span className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-primary" aria-hidden="true" />
              {LOCALE_CONFIGS[locale].label}
            </span>
            <span className="text-3xs text-outline font-mono">{locale.toUpperCase()}</span>
          </button>
          <AnimatePresence>
            {showLocaleMenu && (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                role="menu"
                aria-label={isRtl ? 'اختيار اللغة' : 'Choose language'}
                className="absolute top-full mt-1.5 start-0 w-full bg-[var(--color-surface-container-lowest)] border border-outline-variant rounded-xl shadow-2xl z-10 overflow-hidden"
              >
                {AVAILABLE_UI_LOCALES.map((code) => {
                  const cfg = LOCALE_CONFIGS[code];
                  const active = code === locale;
                  return (
                    <button
                      key={code}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => { setLocale(code); setShowLocaleMenu(false); }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium transition-colors ${
                        active ? 'bg-primary/10 text-primary' : 'text-on-surface-variant hover:bg-surface-container-low'
                      }`}
                    >
                      <span>{cfg.label}</span>
                      <span className="text-3xs text-outline font-mono">{code.toUpperCase()}</span>
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* الوضع الداكن — نُقل هنا من زر عائم في الصفحة الرئيسية */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-on-surface" id="dark-mode-label">{isRtl ? 'الوضع الداكن' : 'Dark Mode'}</label>
          <button
            type="button"
            role="switch"
            aria-checked={darkMode}
            aria-labelledby="dark-mode-label"
            onClick={toggleDarkMode}
            className="w-full flex items-center justify-between gap-2 bg-surface-container-low border border-outline-variant rounded-xl px-4 py-2.5 text-sm hover:bg-surface-container transition-colors"
          >
            <span className="flex items-center gap-2">
              {darkMode ? <Moon className="w-4 h-4 text-primary" aria-hidden="true" /> : <Sun className="w-4 h-4 text-primary" aria-hidden="true" />}
              {darkMode ? (isRtl ? 'مفعّل' : 'On') : (isRtl ? 'غير مفعّل' : 'Off')}
            </span>
            <span
              className={`relative w-10 h-6 rounded-full transition-colors flex-shrink-0 ${darkMode ? 'bg-primary' : 'bg-outline-variant'}`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-all ${
                  darkMode ? 'start-[1.125rem]' : 'start-0.5'
                }`}
              />
            </span>
          </button>
        </div>

        <button
          onClick={handleSave}
          disabled={saving || uploading}
          className="w-full bg-gradient-to-l from-primary to-secondary text-on-primary font-semibold py-3 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-60 hover:shadow-md transition-shadow"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          {isRtl ? 'حفظ التغييرات' : 'Save Changes'}
        </button>
      </motion.div>
    </div>
  );
}