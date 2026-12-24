// ============================================================
//  useChat — WhatsApp contact + verified-transaction hook
//  (extracted from App.tsx)
// ============================================================
//
//  BUG FIX / FEATURE CHANGE: this used to open a fully fake, scripted
//  "in-app chat" (ChatModal.tsx — canned replies, no real messaging,
//  nothing ever reached the seller). Removed per request: contact is now
//  WhatsApp-only, via a real wa.me deep link opened in a new tab. The
//  side effects that mattered (contact_seller analytics + creating the
//  buyer's "verified transaction" so they can later review the product)
//  are preserved exactly as before — only the UI channel changed.
// ============================================================

import { useCallback } from 'react';
import type { Product } from '../types';
import { analytics } from '../lib/analytics';
import { dataService } from '../lib/data-service';
import { buildWhatsAppUrl } from '../lib/format';
import { createLogger } from '../lib/logger';

const log = createLogger('useChat');

export interface UseChatResult {
  handleOpenChat: (name: string, phone: string, avatar?: string, initialMessage?: string) => void;
}

interface UseChatParams {
  selectedProduct: Product | null;
  currentUser: { uid: string } | null;
}

export function useChat(params: UseChatParams): UseChatResult {
  const { selectedProduct, currentUser } = params;

  const handleOpenChat = useCallback(
    (_name: string, phone: string, _avatar?: string, initialMessage?: string) => {
      window.open(buildWhatsAppUrl(phone, initialMessage), '_blank', 'noopener,noreferrer');
      void analytics.contactSeller(selectedProduct?.id || 'unknown');

      // FREE_TIER_MODE: contacting a seller about their product is the
      // client-attested "verified transaction" that unlocks review
      // eligibility for this (buyer, product) pair — direct write, see
      // dataService.createVerifiedTransaction (Spark-tier MVP, no Blaze).
      // Fire-and-forget — idempotent, silently no-ops if the user is the
      // product's owner.
      if (selectedProduct?.id && currentUser?.uid && selectedProduct.ownerId !== currentUser.uid) {
        dataService.createVerifiedTransaction(selectedProduct.id).catch((err: unknown) => {
          log.error('Failed to create verified transaction', err instanceof Error ? err : undefined);
        });
      }
    },
    [selectedProduct, currentUser],
  );

  return { handleOpenChat };
}
