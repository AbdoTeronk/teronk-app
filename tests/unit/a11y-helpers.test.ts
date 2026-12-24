import { describe, it, expect, vi } from 'vitest';
import { clickableProps } from '../../src/lib/a11y';

const key = (k: string, same = true) => {
  const el = {};
  return { key: k, target: el, currentTarget: same ? el : {}, preventDefault: vi.fn() } as never;
};

describe('clickableProps', () => {
  it('exposes button semantics and is focusable', () => {
    const p = clickableProps(() => {}, 'open');
    expect(p.role).toBe('button');
    expect(p.tabIndex).toBe(0);
    expect(p['aria-label']).toBe('open');
  });

  it('activates on Enter and Space, not on other keys', () => {
    const fn = vi.fn();
    const p = clickableProps(fn);
    p.onKeyDown(key('Enter'));
    p.onKeyDown(key(' '));
    p.onKeyDown(key('a'));
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('ignores key presses bubbling from nested controls', () => {
    const fn = vi.fn();
    clickableProps(fn).onKeyDown(key('Enter', false));
    expect(fn).not.toHaveBeenCalled();
  });
});
