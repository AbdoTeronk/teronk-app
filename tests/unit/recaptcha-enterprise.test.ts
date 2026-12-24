// ============================================================
//  Unit tests for src/lib/recaptcha-enterprise.ts
// ============================================================
//
//  Covers isAssessFunctionUndeployed — the pure, DOM-free function
//  that decides whether a failed assessRecaptchaRemote call should
//  explicit opt-in fallback policy when the server Function is unavailable,
//  while production defaults to fail-closed.
//  useRecaptchaAction() itself is NOT tested here —
//  it needs a real DOM (document/window.grecaptcha), which this
//  project's unit tests run in Node without (see vitest.config.ts).
// ============================================================

import { describe, it, expect, vi } from 'vitest';

vi.mock('./firebase/app', () => ({
  getFunctionsInstance: vi.fn(() => null),
}));

vi.mock('./logger', () => ({
  createLogger: vi.fn(() => ({
    debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
    setLevel: vi.fn(), getLevel: vi.fn(() => 'debug'), child: vi.fn(),
  })),
}));

import {
  isAssessFunctionUndeployed,
  getUnverifiedCaptchaResult,
  type CaptchaAction,
  type VerifyCaptchaResult,
} from '../../src/lib/recaptcha-enterprise';

describe('recaptcha-enterprise.ts', () => {
  describe('isAssessFunctionUndeployed', () => {
    it('returns true for the exact Firebase callable "not deployed" error shape', () => {
      expect(isAssessFunctionUndeployed({ code: 'functions/not-found', message: 'x' })).toBe(true);
    });

    it('returns false for a real assessment rejection (no matching code)', () => {
      expect(isAssessFunctionUndeployed({ code: 'functions/invalid-argument', message: 'x' })).toBe(false);
    });

    it('returns false for a network error (plain Error, no code)', () => {
      expect(isAssessFunctionUndeployed(new Error('network error'))).toBe(false);
    });

    it('returns false for other Firebase callable error codes', () => {
      for (const code of ['functions/permission-denied', 'functions/unauthenticated', 'functions/internal', 'functions/resource-exhausted']) {
        expect(isAssessFunctionUndeployed({ code, message: 'x' })).toBe(false);
      }
    });

    it('returns false for null, undefined, and primitive values', () => {
      expect(isAssessFunctionUndeployed(null)).toBe(false);
      expect(isAssessFunctionUndeployed(undefined)).toBe(false);
      expect(isAssessFunctionUndeployed('functions/not-found')).toBe(false);
      expect(isAssessFunctionUndeployed(42)).toBe(false);
    });

    it('returns false for near-miss shapes (missing prefix, wrong case, no code property)', () => {
      expect(isAssessFunctionUndeployed({ code: 'not-found' })).toBe(false);
      expect(isAssessFunctionUndeployed({ code: 'Functions/Not-Found' })).toBe(false);
      expect(isAssessFunctionUndeployed({ message: 'functions/not-found' })).toBe(false);
    });
  });

  describe('explicit unverified fallback policy', () => {
    it('fails closed by default when server-side assessment is unavailable', () => {
      expect(getUnverifiedCaptchaResult(false)).toEqual({ success: false, mode: 'unverified' });
    });

    it('allows the Spark fallback only when explicitly opted in', () => {
      expect(getUnverifiedCaptchaResult(true)).toEqual({
        success: true,
        mode: 'unverified',
        verificationId: 'free-tier-unverified',
      });
    });
  });

  describe('type exports', () => {
    it('CaptchaAction accepts only login/signup', () => {
      const a: CaptchaAction = 'login';
      const b: CaptchaAction = 'signup';
      expect(a).toBe('login');
      expect(b).toBe('signup');
    });

    it('VerifyCaptchaResult supports disabled and unverified modes, including fail-closed results', () => {
      const disabled: VerifyCaptchaResult = { success: true, mode: 'disabled', verificationId: 'dev-bypass' };
      const unverified: VerifyCaptchaResult = { success: false, mode: 'unverified' };
      expect(disabled.mode).toBe('disabled');
      expect(unverified.mode).toBe('unverified');
    });
  });
});
