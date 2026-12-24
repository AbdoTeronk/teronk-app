// R12 — account deletion must work for an ordinary user WITHOUT MFA, while
// admins and users who really have a second factor keep the strict gate.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';

const getUser = vi.fn();
vi.mock('../../functions/src/config', () => ({ auth: { getUser: (...a: unknown[]) => getUser(...a) } }));
vi.mock('firebase-functions/v2', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { requireRecentReauth, requireRecentMfa, isPrivilegedToken, tokenHasSecondFactor } from '../../functions/src/auth/require-mfa';

const nowSec = () => Math.floor(Date.now() / 1000);
const fresh = { auth_time: nowSec() - 30 };
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof HttpsError ? e.code : `other:${String(e)}`; } };

beforeEach(() => { getUser.mockReset(); });

describe('requireRecentReauth', () => {
  it('ordinary user, no MFA, fresh login → allowed (was blocked by requireRecentMfa)', async () => {
    getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [] } });
    expect(await code(requireRecentMfa('u', { ...fresh }, null))).toBe('failed-precondition'); // the old gate
    expect(await code(requireRecentReauth('u', { ...fresh }))).toBe('ok');
  });

  it('ordinary user with a STALE login → must re-authenticate', async () => {
    getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [] } });
    expect(await code(requireRecentReauth('u', { auth_time: nowSec() - 3600 }))).toBe('failed-precondition');
    expect(await code(requireRecentReauth('u', {}))).toBe('failed-precondition');
    expect(await code(requireRecentReauth('u', { auth_time: nowSec() + 600 }))).toBe('failed-precondition');
  });

  it('user who HAS a second factor must have signed in with it', async () => {
    getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [{ uid: 'f' }] } });
    expect(await code(requireRecentReauth('u', { ...fresh }))).toBe('failed-precondition');
    expect(await code(requireRecentReauth('u', { ...fresh, firebase: { sign_in_provider: 'password' } }))).toBe('failed-precondition');
    expect(await code(requireRecentReauth('u', { ...fresh, firebase: { sign_in_second_factor: 'totp' } }))).toBe('ok');
  });

  it('a forged mfaEnabled claim does not substitute for a real second-factor sign-in', async () => {
    getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [{ uid: 'f' }] } });
    expect(await code(requireRecentReauth('u', { ...fresh, mfaEnabled: true }))).toBe('failed-precondition');
  });

  it('privileged roles keep the strict MFA requirement (claim + live factor + fresh)', async () => {
    getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [] } });
    expect(await code(requireRecentReauth('a', { ...fresh, role: 'admin', mfaEnabled: true }))).toBe('failed-precondition');
    expect(await code(requireRecentReauth('a', { ...fresh, role: 'super_admin' }))).toBe('failed-precondition');
    getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [{ uid: 'f' }] } });
    expect(await code(requireRecentReauth('a', { ...fresh, role: 'moderator', mfaEnabled: true }))).toBe('ok');
  });

  it('fails CLOSED when Auth cannot be read (never assumes "no MFA")', async () => {
    getUser.mockRejectedValue(new Error('auth down'));
    expect(await code(requireRecentReauth('u', { ...fresh }))).toBe('internal');
  });
});

describe('token helpers', () => {
  it('isPrivilegedToken', () => {
    expect(isPrivilegedToken({ role: 'moderator' })).toBe(true);
    expect(isPrivilegedToken({ admin: true })).toBe(true);
    expect(isPrivilegedToken({ role: 'buyer' })).toBe(false);
    expect(isPrivilegedToken({})).toBe(false);
  });
  it('tokenHasSecondFactor', () => {
    expect(tokenHasSecondFactor({ firebase: { sign_in_second_factor: 'phone' } })).toBe(true);
    expect(tokenHasSecondFactor({ firebase: {} })).toBe(false);
    expect(tokenHasSecondFactor({})).toBe(false);
  });
});
