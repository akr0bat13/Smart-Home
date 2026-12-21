import { describe, expect, it } from 'vitest';
import type { MemberInput } from '../api/client';
import { allowed, describeAgent, diffAccess, levelOf, overrideOf, setOverride } from './access';

const base: MemberInput = { role: 'family', grants: [], denies: [], roomIds: null, deviceAllow: [], deviceDeny: [], accessExpiresAt: null };

describe('access model helpers', () => {
  it('overrides exist only when they differ from the role, and switching back clears them', () => {
    expect(overrideOf('lighting.view', base)).toBe('role');
    const denied = setOverride(base, 'lighting.view', 'deny');
    expect(overrideOf('lighting.view', denied)).toBe('deny'); expect(allowed('lighting.view', denied)).toBe(false);
    expect(setOverride(denied, 'lighting.view', 'role')).toEqual(base);
    expect(setOverride(base, 'lighting.view', 'allow')).toEqual(base); // already given by the role: not an override
    const granted = setOverride(base, 'cameras.view', 'allow');
    expect(overrideOf('cameras.view', granted)).toBe('allow'); expect(allowed('cameras.view', granted)).toBe(true);
  });
  it('a role change is reported together with the permissions it adds and removes', () => {
    const d = diffAccess(base, { ...base, role: 'viewer' });
    expect(d.roleChanged).toBe(true); expect(d.removed).toContain('lighting.control'); expect(d.added).toEqual([]);
  });
  it('levels: none, view only, control', () => {
    expect(levelOf('lighting', new Set())).toBe('none');
    expect(levelOf('lighting', new Set(['lighting.view']))).toBe('view');
    expect(levelOf('lighting', new Set(['lighting.view', 'lighting.control']))).toBe('control');
  });
  it('user agent: only what is stated', () => {
    expect(describeAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537')).toEqual({ browser: 'Chrome', system: 'Android' });
    expect(describeAgent(null)).toEqual({ browser: null, system: null });
  });
});
