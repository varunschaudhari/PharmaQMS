import { beforeEach, describe, expect, it } from 'vitest';
import { loadOnboardingStatus, saveOnboardingStatus } from './onboarding-preferences';

describe('onboarding-preferences', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to unknown when nothing is saved', () => {
    expect(loadOnboardingStatus()).toBe('unknown');
  });

  it('round-trips active and done', () => {
    saveOnboardingStatus('active');
    expect(loadOnboardingStatus()).toBe('active');

    saveOnboardingStatus('done');
    expect(loadOnboardingStatus()).toBe('done');
  });

  it('treats a corrupt/unexpected stored value as unknown', () => {
    localStorage.setItem('pharmaqms.getting-started-status', 'garbage');
    expect(loadOnboardingStatus()).toBe('unknown');
  });
});
