// ============================================================
//  placeholder-email.ts — pure check used by the legal-config gate (R12)
// ============================================================
//  Reserved / documentation domains (RFC 2606 + RFC 6761) can never be a
//  monitored mailbox. `@teronk.example` was the placeholder this project
//  originally shipped; the production gate must keep rejecting that shape.
//  Pure (no firebase imports) so the unit suite can run it directly.
// ============================================================

const PLACEHOLDER_EMAIL_DOMAIN = /@(?:[^@\s]+\.)?(?:example|invalid|test|localhost)$|@(?:[^@\s]+\.)?example\.(?:com|org|net)$/i;

export const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** True when `email` is on a non-deliverable placeholder / reserved domain. */
export function isPlaceholderEmail(email: string | undefined | null): boolean {
  const e = (email ?? '').trim();
  return e.length > 0 && PLACEHOLDER_EMAIL_DOMAIN.test(e);
}
