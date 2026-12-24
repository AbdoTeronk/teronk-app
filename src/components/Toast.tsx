import { useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { CheckCircle, AlertCircle, Info } from 'lucide-react';

export interface ToastData {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

interface ToastProps {
  toast: ToastData | null;
  onClose: () => void;
}

export default function Toast({ toast, onClose }: ToastProps) {
  useEffect(() => {
    if (toast) {
      const t = setTimeout(onClose, 3500);
      return () => clearTimeout(t);
    }
  }, [toast, onClose]);

  const icons = {
    success: <CheckCircle className="w-5 h-5 text-secondary" />,
    error: <AlertCircle className="w-5 h-5 text-error" />,
    info: <Info className="w-5 h-5 text-tertiary" />,
  };

  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          initial={{ opacity: 0, y: 40, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[120] w-[min(92vw,380px)]"
        >
          <div role="status" aria-live="polite" className="flex items-center gap-3 bg-surface border border-outline-variant rounded-xl shadow-lift px-4 py-3.5">
            <span className="shrink-0 w-9 h-9 rounded-full bg-surface-container-low flex items-center justify-center">
              {icons[toast.type]}
            </span>
            <p className="text-sm font-medium text-on-surface leading-snug flex-1">{toast.message}</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
