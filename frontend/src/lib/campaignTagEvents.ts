export const CAMPAIGN_TAGS_CHANGED_EVENT = 'esiana:campaign-tags-changed';

export function announceCampaignTagsChanged(campaignHandle: string): void {
  window.dispatchEvent(new CustomEvent(CAMPAIGN_TAGS_CHANGED_EVENT, { detail: { campaignHandle } }));
}

export function subscribeCampaignTagsChanged(campaignHandle: string, listener: () => void): () => void {
  const handle = (event: Event) => {
    const detail = (event as CustomEvent<{ campaignHandle?: string }>).detail;
    if (!detail?.campaignHandle || detail.campaignHandle === campaignHandle) listener();
  };
  window.addEventListener(CAMPAIGN_TAGS_CHANGED_EVENT, handle);
  return () => window.removeEventListener(CAMPAIGN_TAGS_CHANGED_EVENT, handle);
}
