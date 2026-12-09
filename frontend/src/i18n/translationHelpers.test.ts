import { expect, test, vi } from 'vitest';
import { initI18n } from './initI18n';
import { journalStateSummary } from './journalRelease';
import { translateSidebarZoneHeader } from './sidebarLabels';

const i18n = initI18n();

test('sidebar zone headers use their translation before the stored label', () => {
  expect(translateSidebarZoneHeader('play', 'Custom play')).toBe('PLAY');
  expect(translateSidebarZoneHeader('world', 'Custom world')).toBe('WORLD');
});

test('untranslated sidebar zone headers use the stored label or the zone name', () => {
  const exists = vi.spyOn(i18n, 'exists').mockReturnValue(false);
  try {
    expect(translateSidebarZoneHeader('play', 'Custom play')).toBe('Custom play');
    expect(translateSidebarZoneHeader('world')).toBe('WORLD');
  } finally {
    exists.mockRestore();
  }
});

test('journal summaries interpolate the unmet condition count', () => {
  expect(journalStateSummary('pending', 3, true, i18n.getFixedT('en'))).toBe(
    'Waiting on the world — 3 condition(s) still need to be met before this goes out.',
  );
});
