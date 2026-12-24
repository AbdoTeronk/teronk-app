import { describe, expect, it } from 'vitest';
import { isPlaceholderEmail, EMAIL_SHAPE } from '../../functions/src/system/placeholder-email';

describe('isPlaceholderEmail (legal-config production gate)', () => {
  it.each(['privacy@teronk.example', 'a@example.com', 'a@mail.example.org', 'a@x.invalid', 'a@host.test', 'a@localhost'])('rejects %s', (e) => {
    expect(isPlaceholderEmail(e)).toBe(true);
  });
  it.each(['support@teronk.com', 'privacy@company.eg', 'x@examplesite.com'])('accepts %s', (e) => {
    expect(isPlaceholderEmail(e)).toBe(false);
  });
  it('empty is not "placeholder" (shape check handles it)', () => {
    expect(isPlaceholderEmail('')).toBe(false);
    expect(EMAIL_SHAPE.test('')).toBe(false);
    expect(EMAIL_SHAPE.test('not-an-email')).toBe(false);
  });
});
