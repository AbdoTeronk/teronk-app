// ============================================================
//  ProfileHeader — extracted from ProfileView
// ============================================================
//  Displays the user's avatar, name, provider badge, stats row
//  (My Listings / Wishlist / Chats Inbox), and the Edit Profile /
//  Log Out / Sign In action buttons.
// ============================================================

import { User, MessageCircle } from 'lucide-react';
import type { UserData } from '../types';
import OptimizedImage from './OptimizedImage';
import { clickableProps } from '../lib/a11y';

interface ProfileHeaderProps {
  currentUser?: UserData | null;
  lang: 'ar' | 'en';
  myListingsCount: number;
  favoritesCount: number;
  onEditProfile: () => void;
  onLogout?: () => void | Promise<void>;
  onLoginClick?: () => void;
  onOpenChat?: (name: string, phone: string, avatar?: string, initialMsg?: string) => void;
}

export default function ProfileHeader({
  currentUser,
  lang,
  myListingsCount,
  favoritesCount,
  onEditProfile,
  onLogout,
  onLoginClick,
  onOpenChat,
}: ProfileHeaderProps) {
  const isRtl = lang === 'ar';

  return (
    <>
      {/* Profile Header Block */}
      <div className="bg-[var(--color-surface-container-lowest)] rounded-2xl p-6 border border-outline-variant/35 shadow-sm flex flex-col md:flex-row items-center gap-4 text-center md:text-right">
        <div className="w-20 h-20 rounded-full bg-secondary-container flex items-center justify-center text-primary-container border-2 border-primary/20 shadow-inner overflow-hidden flex-shrink-0">
          {currentUser?.avatar ? (
            <OptimizedImage
              src={currentUser.avatar}
              alt={currentUser.name}
              width={80}
              height={80}
              className="w-full h-full object-cover"
            />
          ) : (
            <User className="w-10 h-10 text-primary" />
          )}
        </div>
        <div className="flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2 justify-center md:justify-start">
            <h2 className="font-sans font-extrabold text-xl text-primary">
              {currentUser?.name || (isRtl ? 'تيرونك كابدو' : 'Teronk Abdo')}
            </h2>
            {currentUser?.governorate && (
              <span className="bg-secondary-container text-on-secondary-container px-2.5 py-0.5 rounded-full text-xs font-semibold border border-secondary/40 flex items-center gap-1">
                📍 {currentUser.governorate}
              </span>
            )}
          </div>
          <p className="text-xs text-outline font-semibold">
            {currentUser?.phone ? `📱 ${currentUser.phone}` : ''} {currentUser?.email ? ` | ✉️ ${currentUser.email}` : ''} {!currentUser?.phone && !currentUser?.email ? (isRtl ? 'تصفح كزائر غير مسجل' : 'Unregistered guest browser') : ''}
          </p>
          <div className={`inline-block px-3 py-1 rounded-full text-3xs font-semibold uppercase tracking-wider ${
            currentUser?.provider === 'facebook'
              ? 'bg-accent/10 text-accent border border-accent/30'
              : currentUser?.provider === 'whatsapp'
              ? 'bg-[#25D366]/10 text-[#128C7E] border border-[#25D366]/30'
              : currentUser?.provider === 'google'
              ? 'bg-error/10 text-error border border-error/30'
              : currentUser?.provider === 'email'
              ? 'bg-primary-container text-on-primary-container border border-primary/40'
              : currentUser?.provider === 'phone'
              ? 'bg-primary-container text-primary-dark border border-primary/30'
              : currentUser?.provider === 'guest'
              ? 'bg-surface-container text-on-surface-variant border border-outline-variant'
              : 'bg-primary/10 text-primary'
          }`}>
            {currentUser?.provider === 'facebook'
              ? (isRtl ? '✓ موثق عبر فيسبوك' : '✓ Facebook Verified')
              : currentUser?.provider === 'whatsapp'
              ? (isRtl ? '✓ موثق عبر الواتساب 🟢' : '✓ WhatsApp Verified 🟢')
              : currentUser?.provider === 'google'
              ? (isRtl ? '✓ موثق عبر Google 🌐' : '✓ Google Verified 🌐')
              : currentUser?.provider === 'email'
              ? (isRtl ? '✓ موثق ببيانات الحساب' : '✓ Account Verified')
              : currentUser?.provider === 'phone'
              ? (isRtl ? '✓ موثق برقم الهاتف' : '✓ Phone Verified')
              : currentUser?.provider === 'guest'
              ? (isRtl ? 'وضع الزائر' : 'Guest Mode')
              : (isRtl ? 'مزارع معتمد' : 'Verified Grower Partner')}
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <button
            onClick={onEditProfile}
            className="px-5 py-2.5 bg-primary text-white hover:bg-primary/90 rounded-full text-xs font-semibold transition-all active:scale-95 duration-100 cursor-pointer"
          >
            {isRtl ? 'تعديل الملف ✏️' : 'Edit Profile ✏️'}
          </button>
          {currentUser && currentUser.provider !== 'guest' ? (
            <button
              onClick={onLogout}
              className="px-5 py-2.5 bg-error/10 hover:bg-error/20 text-error border border-error/30 rounded-full text-xs font-semibold transition-all active:scale-95 duration-100 cursor-pointer"
            >
              {isRtl ? 'تسجيل الخروج 👤' : 'Log Out 👤'}
            </button>
          ) : (
            <button
              onClick={onLoginClick}
              className="px-5 py-2.5 bg-primary text-white hover:bg-primary-dark rounded-full text-xs font-semibold transition-all active:scale-95 duration-100 cursor-pointer animate-pulse"
            >
              {isRtl ? 'تسجيل الدخول الآن 🔑' : 'Sign In Now 🔑'}
            </button>
          )}
          {/* زر إعدادات الحساب — يُستبدل بلوحة التوثيق أدناه */}
        </div>
      </div>

      {/* Stats Cluster Grid */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-[var(--color-surface-container-lowest)] p-4 rounded-xl border border-outline-variant/35 text-center space-y-1 shadow-sm">
          <span className="block text-2xl font-extrabold text-primary">
            {myListingsCount}
          </span>
          <span className="block text-3xs md:text-xs text-on-surface-variant font-medium">
            {isRtl ? 'إعلاناتي' : 'My Listings'}
          </span>
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] p-4 rounded-xl border border-outline-variant/35 text-center space-y-1 shadow-sm">
          <span className="block text-2xl font-extrabold text-primary">
            {favoritesCount}
          </span>
          <span className="block text-3xs md:text-xs text-on-surface-variant font-medium">
            {isRtl ? 'المفضلة' : 'My Wishlist'}
          </span>
        </div>
        <div
          {...clickableProps(() => onOpenChat && onOpenChat(isRtl ? 'مركز دعم عملاء تيرونك' : 'Teronk Customer Support Hub', '+20 155 466 5350'))}
          className="bg-[var(--color-surface-container-lowest)] p-4 rounded-xl border border-outline-variant/35 text-center space-y-1 shadow-sm cursor-pointer hover:bg-surface-container-low transition-colors"
        >
          {/* BUG FIX: this used to show a hardcoded "4" — a fake unread-
              message count left over from the removed fake in-app chat.
              Now that this tile just launches a real WhatsApp chat, a
              fabricated inbox number would be actively misleading. */}
          <span className="flex items-center justify-center text-primary">
            <MessageCircle className="w-6 h-6" />
          </span>
          <span className="block text-3xs md:text-xs text-on-surface-variant font-medium">
            {isRtl ? 'الدعم عبر واتساب' : 'WhatsApp Support'}
          </span>
        </div>
      </div>
    </>
  );
}