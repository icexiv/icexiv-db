import { siteUrl } from './urls';
import type { QuestIconKey } from './quest-icons';

function publicBase(base: string) {
  return base.startsWith('/') ? siteUrl(base) : base;
}
export const media = Object.fromEntries(Object.entries(__MEDIA_BASES__).map(([k, base]) => [k, publicBase(base)])) as typeof __MEDIA_BASES__;
export const hasMedia = Object.values(media).some(Boolean);
export const hasPreview = __PREVIEW_SDK__ && Boolean(media.manifest && media.index && media.blobs);
export const iconUrl = (id: string) => media.icons && id && id !== '0'
  ? `${media.icons}/${id}.webp` : siteUrl('icon-placeholder.svg');
export const portraitUrl = (id: string) => media.portraits && id ? `${media.portraits}/${id}.webp` : '';
export const mapUrl = (texId: string) => media.maps && texId ? `${media.maps}/${texId.replaceAll('/', '_')}.webp` : '';
export const questIconUrl = (key: QuestIconKey) => siteUrl(`quest-icons/${key}.png`);
export const achievementIconUrl = (key: string) => siteUrl(`achievement-icons/${key && /^[A-Za-z0-9_-]+$/.test(key) ? key : 'default'}.png`);
