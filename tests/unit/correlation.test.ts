// ============================================================
//  Unit Tests for src/lib/correlation.ts
// ============================================================
//  Closes a real coverage gap: this module was at 0% despite being
//  pure, side-effect-scoped TS with no Firebase/DOM dependency — it
//  only touches a module-local variable — so it's fully unit-testable.
// ============================================================

import { describe, it, expect, beforeEach } from 'vitest';
import {
  generateCorrelationId,
  generatePrefixedCorrelationId,
  getCorrelationId,
  setCorrelationId,
  clearCorrelationId,
  hasCorrelationId,
  withCorrelation,
  withCorrelationSync,
  withCorrelationData,
  extractCorrelationId,
  getErrorCorrelationId,
  logContext,
  initCorrelation,
  resetCorrelation,
} from '../../src/lib/correlation';

const UUID_LIKE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

describe('correlation', () => {
  beforeEach(() => {
    clearCorrelationId();
  });

  describe('generateCorrelationId', () => {
    it('produces a v4-like uuid string', () => {
      const id = generateCorrelationId();
      expect(id).toMatch(UUID_LIKE);
    });

    it('produces unique values across calls', () => {
      const ids = new Set(Array.from({ length: 50 }, () => generateCorrelationId()));
      expect(ids.size).toBe(50);
    });
  });

  describe('generatePrefixedCorrelationId', () => {
    it('prefixes the generated id', () => {
      const id = generatePrefixedCorrelationId('pay');
      expect(id.startsWith('pay-')).toBe(true);
      expect(id.slice(4)).toMatch(UUID_LIKE);
    });
  });

  describe('client-side state', () => {
    it('has no correlation id initially', () => {
      expect(hasCorrelationId()).toBe(false);
    });

    it('generates and caches an id on first getCorrelationId call', () => {
      const first = getCorrelationId();
      const second = getCorrelationId();
      expect(first).toBe(second);
      expect(hasCorrelationId()).toBe(true);
    });

    it('setCorrelationId sets a valid non-empty string id', () => {
      setCorrelationId('custom-id-123');
      expect(getCorrelationId()).toBe('custom-id-123');
    });

    it('setCorrelationId ignores empty string', () => {
      setCorrelationId('seed-id');
      setCorrelationId('');
      expect(getCorrelationId()).toBe('seed-id');
    });

    it('setCorrelationId ignores non-string values', () => {
      setCorrelationId('seed-id-2');
      // @ts-expect-error - deliberately testing runtime guard
      setCorrelationId(12345);
      expect(getCorrelationId()).toBe('seed-id-2');
    });

    it('clearCorrelationId resets state', () => {
      setCorrelationId('to-clear');
      clearCorrelationId();
      expect(hasCorrelationId()).toBe(false);
    });
  });

  describe('withCorrelation (async)', () => {
    it('returns the operation result', async () => {
      const result = await withCorrelation(async () => 'ok');
      expect(result).toBe('ok');
    });

    it('attaches correlation id to a thrown Error', async () => {
      setCorrelationId('async-corr-id');
      await expect(
        withCorrelation(async () => {
          throw new Error('boom');
        })
      ).rejects.toThrow('boom');

      try {
        await withCorrelation(async () => {
          throw new Error('boom2');
        }, 'explicit-id');
      } catch (err) {
        expect(getErrorCorrelationId(err)).toBe('explicit-id');
      }
    });

    it('attaches correlation id to a non-Error thrown value', async () => {
      try {
        await withCorrelation(async () => {
          // eslint-disable-next-line @typescript-eslint/no-throw-literal
          throw { custom: true };
        }, 'obj-id');
      } catch (err) {
        expect(getErrorCorrelationId(err)).toBe('obj-id');
      }
    });
  });

  describe('withCorrelationSync', () => {
    it('returns the operation result', () => {
      const result = withCorrelationSync(() => 42);
      expect(result).toBe(42);
    });

    it('attaches correlation id on throw', () => {
      try {
        withCorrelationSync(() => {
          throw new Error('sync-boom');
        }, 'sync-id');
      } catch (err) {
        expect(getErrorCorrelationId(err)).toBe('sync-id');
      }
    });
  });

  describe('withCorrelationData', () => {
    it('adds _correlationId to a copy of the input data', () => {
      setCorrelationId('data-id');
      const input = { productId: 'abc123', quantity: 2 };
      const result = withCorrelationData(input);
      expect(result).toEqual({ productId: 'abc123', quantity: 2, _correlationId: 'data-id' });
      // original object is not mutated
      expect(input).not.toHaveProperty('_correlationId');
    });
  });

  describe('extractCorrelationId', () => {
    it('extracts an existing _correlationId and strips it from data', () => {
      const { _correlationId, data } = extractCorrelationId({
        _correlationId: 'from-request',
        foo: 'bar',
      });
      expect(_correlationId).toBe('from-request');
      expect(data).toEqual({ foo: 'bar' });
      expect(data).not.toHaveProperty('_correlationId');
    });

    it('generates a new id when data is undefined', () => {
      const { _correlationId, data } = extractCorrelationId(undefined);
      expect(_correlationId).toMatch(UUID_LIKE);
      expect(data).toEqual({});
    });

    it('generates a new id when _correlationId is absent', () => {
      const { _correlationId, data } = extractCorrelationId({ foo: 1 });
      expect(_correlationId).toMatch(UUID_LIKE);
      expect(data).toEqual({ foo: 1 });
    });
  });

  describe('getErrorCorrelationId', () => {
    it('returns undefined for an Error with no correlation attached', () => {
      expect(getErrorCorrelationId(new Error('plain'))).toBeUndefined();
    });

    it('returns undefined for null/primitive values', () => {
      expect(getErrorCorrelationId(null)).toBeUndefined();
      expect(getErrorCorrelationId('a string error')).toBeUndefined();
      expect(getErrorCorrelationId(42)).toBeUndefined();
    });

    it('reads correlationId off a plain object error', () => {
      const errObj = { correlationId: 'plain-obj-id' };
      expect(getErrorCorrelationId(errObj)).toBe('plain-obj-id');
    });
  });

  describe('logContext', () => {
    it('includes the current correlation id', () => {
      setCorrelationId('log-ctx-id');
      expect(logContext()).toEqual({ correlationId: 'log-ctx-id' });
    });

    it('merges extra fields', () => {
      setCorrelationId('log-ctx-id-2');
      expect(logContext({ amount: 100 })).toEqual({
        correlationId: 'log-ctx-id-2',
        amount: 100,
      });
    });
  });

  describe('session lifecycle', () => {
    it('initCorrelation sets and returns a fresh id', () => {
      const id = initCorrelation();
      expect(id).toMatch(UUID_LIKE);
      expect(getCorrelationId()).toBe(id);
    });

    it('resetCorrelation replaces the current id with a new one', () => {
      const first = initCorrelation();
      const second = resetCorrelation();
      expect(second).toMatch(UUID_LIKE);
      expect(second).not.toBe(first);
      expect(getCorrelationId()).toBe(second);
    });
  });
});
