import { describe, expect, it } from 'vitest';
import { AsyncSelectionGuard } from './asyncSelectionGuard';

describe('AsyncSelectionGuard', () => {
  it('discards crop results owned by an earlier selection or skip action', async () => {
    const guard = new AsyncSelectionGuard();
    let finish!: (value: string) => void;
    const pendingCrop = new Promise<string>((resolve) => { finish = resolve; });
    const oldSelection = guard.begin();
    const newSelection = guard.begin();
    finish('stale-crop');
    expect(await pendingCrop).toBe('stale-crop');
    expect(guard.isCurrent(oldSelection)).toBe(false);
    expect(guard.isCurrent(newSelection)).toBe(true);
    guard.invalidate();
    expect(guard.isCurrent(newSelection)).toBe(false);
  });
});
