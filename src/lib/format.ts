export function formatPrice(price: number | null | undefined, lang: 'ar' | 'en'): string {
  if (price === null || price === undefined) {
    return lang === 'ar' ? 'تواصل للسعر' : 'Contact for price';
  }
  return price.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US');
}

// BUG FIX (replaces the fake in-app chat): phone numbers are stored as
// entered in AddProductView, typically a local Egyptian number with no
// country code (placeholder shown to sellers is "01012345678"), sometimes
// with a leading "+" and country code if the user typed one. wa.me
// requires the full international number, digits only, no "+", no
// leading 0. Strip everything but digits, and if what's left looks like
// a local Egyptian mobile number (starts with 0, 10-11 digits), swap the
// leading 0 for Egypt's country code (20) — this app is Egypt-only
// (EGP pricing, Vodafone Cash). Numbers that already include a country
// code are passed through unchanged.
export function buildWhatsAppUrl(phone: string, message?: string): string {
  let digits = phone.replace(/\D/g, '');
  if (/^0\d{9,10}$/.test(digits)) digits = `20${digits.slice(1)}`;
  const base = `https://wa.me/${digits}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}
