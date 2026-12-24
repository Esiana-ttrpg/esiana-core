import assert from 'node:assert/strict';
import { it } from 'node:test';
import { announceCampaignTagsChanged, subscribeCampaignTagsChanged } from './campaignTagEvents';

it('notifies only subscribers for the changed campaign and supports cleanup', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const target = new EventTarget();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target });
  try {
    let campaignACount = 0;
    let campaignBCount = 0;
    const unsubscribeA = subscribeCampaignTagsChanged('campaign-a', () => { campaignACount += 1; });
    subscribeCampaignTagsChanged('campaign-b', () => { campaignBCount += 1; });
    announceCampaignTagsChanged('campaign-a');
    assert.equal(campaignACount, 1);
    assert.equal(campaignBCount, 0);
    unsubscribeA();
    announceCampaignTagsChanged('campaign-a');
    assert.equal(campaignACount, 1);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete (globalThis as { window?: unknown }).window;
  }
});
