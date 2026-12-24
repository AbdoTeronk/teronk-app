import { motion, AnimatePresence } from 'motion/react';
import { WifiOff } from 'lucide-react';

interface OfflineBannerProps {
  isOnline: boolean;
  lang: 'ar' | 'en';
}

export default function OfflineBanner({ isOnline, lang }: OfflineBannerProps) {
  return (
    <AnimatePresence>
      {!isOnline && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="bg-secondary-strong text-white text-center text-xs font-medium px-4 py-2 flex items-center justify-center gap-2 overflow-hidden"
        >
          <WifiOff className="w-4 h-4" />
          {lang === 'ar' ? "أنت غير متصل بالإنترنت — بعض الميزات قد لا تعمل" : "You're offline — some features may not work"}
        </motion.div>
      )}
    </AnimatePresence>
  );
}