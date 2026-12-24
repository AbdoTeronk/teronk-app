import React from 'react';
import { motion } from 'motion/react';
import { Wheat, Truck, LandPlot, ConciergeBell, Plus } from 'lucide-react';
import { useLocale } from '../lib/i18n';

// V60 BUG FIX: this component hardcoded Arabic/English label text
// directly in TABS and took a binary `lang: 'ar' | 'en'` prop, while the
// rest of the app supports 9 locales via useLocale()/t() (see
// src/locales/*.ts — de/es/fr/hi/pt/tr/zh all exist). A visitor using
// any locale other than Arabic or English saw this one navigation bar
// always in English regardless of their actual selection — everything
// else in the app translated correctly, just not this. The 'nav.market'
// / 'nav.transport' / 'nav.add' / 'nav.lands' / 'nav.services' keys
// already existed in all 9 locale files, unused, presumably prepared
// for exactly this migration.
interface BottomNavProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onAddListingClick: () => void;
}

const TABS: { id: string; key: string; icon: typeof Wheat; isAdd?: boolean }[] = [
  { id: 'market', key: 'nav.market', icon: Wheat },
  { id: 'transport', key: 'nav.transport', icon: Truck },
  { id: 'add', key: 'nav.add', icon: Plus, isAdd: true },
  { id: 'lands', key: 'nav.lands', icon: LandPlot },
  { id: 'services', key: 'nav.services', icon: ConciergeBell },
];

function BottomNav({ activeTab, setActiveTab, onAddListingClick }: BottomNavProps) {
  const { t, dir } = useLocale();
  const isRtl = dir === 'rtl';
  return (
    <nav
      className="fixed bottom-0 inset-x-0 z-50 bg-surface/95 backdrop-blur-md border-t border-outline-variant/70 pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_34px_-14px_rgb(46_125_50/0.25)]"
      // V21 Phase 21 — label the navigation region for screen readers.
      aria-label={isRtl ? 'التنقل الرئيسي' : 'Main navigation'}
    >
      <div className="max-w-7xl mx-auto grid grid-cols-5 px-1 md:px-4">
        {TABS.map(tab => {
          const active = tab.isAdd ? activeTab === 'add' : activeTab === tab.id;
          const label = t(tab.key);
          if (tab.isAdd) {
            return (
              <button
                key={tab.id}
                type="button"
                onClick={onAddListingClick}
                // V21 Phase 21 — WCAG 2.5.5 target size: 44x44 minimum.
                // The 11x11 icon wrapper + label easily clears this; the
                // explicit min-h/min-w guards against accidental CSS drift.
                aria-label={label}
                className="relative min-h-[44px] min-w-[44px] flex flex-col items-center gap-0.5 py-1.5 group"
              >
                <motion.span
                  whileHover={{ scale: 1.12, rotate: 90 }}
                  whileTap={{ scale: 0.9 }}
                  className="w-11 h-11 -mt-3 rounded-full bg-gradient-to-br from-tertiary to-tertiary-deep text-on-tertiary-container flex items-center justify-center shadow-lift border-4 border-background group-hover:shadow-glow transition-shadow"
                >
                  <Plus className="w-5 h-5" strokeWidth={3} />
                </motion.span>
                <span className="text-3xs font-semibold text-tertiary-deep">{label}</span>
              </button>
            );
          }
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              // V21 Phase 21 — WCAG 2.5.5 target size + accessible name.
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              className="relative min-h-[44px] min-w-[44px] flex flex-col items-center gap-1 py-2 group"
            >
              {active && (
                <motion.span
                  layoutId="nav-pill"
                  className="absolute inset-x-2 top-1.5 h-8 rounded-full bg-primary-container/80"
                  transition={{ type: 'spring', bounce: 0.3, duration: 0.5 }}
                />
              )}
              <tab.icon
                className={`w-5 h-5 relative z-10 transition-colors ${active ? 'text-primary-deep' : 'text-on-surface-variant group-hover:text-primary'}`}
                strokeWidth={active ? 2.4 : 2}
                aria-hidden="true"
              />
              <span className={`relative z-10 text-3xs font-medium ${active ? 'text-primary-deep' : 'text-on-surface-variant'}`}>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
// === END ===

// React.memo: prevents re-render when parent state changes but our props
// (activeTab, setActiveTab, onAddListingClick) are referentially stable.
// Crucial because App.tsx re-renders on every product list update.
// Locale changes still re-render this component regardless of memo —
// useLocale() carries its own internal state/event-listener, which is
// unaffected by React.memo's parent-props comparison (same pattern as
// ProductCard.tsx).
const BottomNavMemo = React.memo(BottomNav, (prev, next) =>
  prev.activeTab === next.activeTab &&
  prev.setActiveTab === next.setActiveTab &&
  prev.onAddListingClick === next.onAddListingClick
);

export default BottomNavMemo;
