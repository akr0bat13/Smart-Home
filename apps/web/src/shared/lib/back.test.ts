import { describe, expect, it, vi } from 'vitest';
import { handleBack, parentPath, pushBackLayer } from './back';

const nav = () => ({ back: vi.fn(), replace: vi.fn() });

describe('Android back', () => {
  it('derives the logical parent', () => {
    expect(parentPath('/settings/members/42/edit')).toBe('/settings/members/42');
    expect(parentPath('/settings')).toBe('/');
    expect(parentPath('/rooms/living/')).toBe('/rooms');
  });
  it('closes the topmost layer before anything else, one per press', () => {
    const a = vi.fn(), b = vi.fn(), n = nav();
    const offA = pushBackLayer(a), offB = pushBackLayer(b);
    expect(handleBack(n, '/garden', 3)).toBe('layer'); expect(b).toHaveBeenCalledTimes(1); expect(a).not.toHaveBeenCalled();
    offB();
    expect(handleBack(n, '/garden', 3)).toBe('layer'); expect(a).toHaveBeenCalledTimes(1);
    offA();
    expect(n.back).not.toHaveBeenCalled();
  });
  it('then history, then parent (no loop), then exit at the root', () => {
    const n = nav();
    expect(handleBack(n, '/settings/members', 2)).toBe('history'); expect(n.back).toHaveBeenCalled();
    expect(handleBack(n, '/settings/members/1', 0)).toBe('parent'); expect(n.replace).toHaveBeenCalledWith('/settings/members');
    expect(handleBack(n, '/', 0)).toBe('exit');
    expect(handleBack(n, '/login', 0)).toBe('exit');
  });
});
