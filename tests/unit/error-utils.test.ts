// ============================================================
//  Unit Tests: Error Narrowing Helpers
//  functions covered: src/lib/error-utils.ts
// ============================================================
//
//  Pure type-narrowing helpers over `catch (err: unknown)`. The
//  FirebaseError class itself needs no emulator/network — it's just
//  a plain Error subclass — so this is fully unit-testable.
//  Added to close a real coverage gap (this file previously had 0%).
// ============================================================

import { describe, expect, test } from 'vitest';
import { FirebaseError } from 'firebase/app';
import { getErrorMessage, getErrorCode } from '../../src/lib/error-utils';

describe('getErrorMessage', () => {
  test('returns the message from a FirebaseError', () => {
    const err = new FirebaseError('auth/user-not-found', 'User not found');
    expect(getErrorMessage(err, 'fallback')).toBe('User not found');
  });

  test('falls back when a FirebaseError has an empty message', () => {
    const err = new FirebaseError('auth/unknown', '');
    expect(getErrorMessage(err, 'fallback text')).toBe('fallback text');
  });

  test('returns the message from a plain Error', () => {
    expect(getErrorMessage(new Error('boom'), 'fallback')).toBe('boom');
  });

  test('falls back when a plain Error has an empty message', () => {
    expect(getErrorMessage(new Error(''), 'fallback text')).toBe('fallback text');
  });

  test('returns the fallback for a non-Error thrown value (e.g. a string or object)', () => {
    expect(getErrorMessage('some string', 'fallback')).toBe('fallback');
    expect(getErrorMessage({ weird: true }, 'fallback')).toBe('fallback');
    expect(getErrorMessage(undefined, 'fallback')).toBe('fallback');
    expect(getErrorMessage(null, 'fallback')).toBe('fallback');
  });
});

describe('getErrorCode', () => {
  test('returns the code from a FirebaseError', () => {
    const err = new FirebaseError('permission-denied', 'Permission denied');
    expect(getErrorCode(err)).toBe('permission-denied');
  });

  test('returns undefined for a plain Error (no .code)', () => {
    expect(getErrorCode(new Error('boom'))).toBeUndefined();
  });

  test('returns undefined for a non-Error thrown value', () => {
    expect(getErrorCode('some string')).toBeUndefined();
    expect(getErrorCode(undefined)).toBeUndefined();
  });
});
