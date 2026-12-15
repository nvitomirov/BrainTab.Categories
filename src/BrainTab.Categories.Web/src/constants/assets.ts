import { t } from '../i18n';
import type { AvatarId } from '../shared/gameTypes';

export { default as BRAND_LOGO_URL } from '../assets/braintab-hedgehog-logo-v5.png';

export interface AvatarOption {
  id: AvatarId;
  label: string;
  url: string;
  fallbackBg: string;
  fallbackText: string;
  initial: string;
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  {
    id: 'fox',
    get label() { return t('profile:fox'); },
    url: '/assets/fox.png',
    fallbackBg: '#FFE0B5',
    fallbackText: '#5A3100',
    get initial() { return this.label[0]; },
  },
  {
    id: 'frog',
    get label() { return t('profile:frog'); },
    url: '/assets/frog.png',
    fallbackBg: '#C9F2DE',
    fallbackText: '#073B23',
    get initial() { return this.label[0]; },
  },
  {
    id: 'koala',
    get label() { return t('profile:koala'); },
    url: '/assets/koala.png',
    fallbackBg: '#CBE4FF',
    fallbackText: '#08335E',
    get initial() { return this.label[0]; },
  },
  {
    id: 'panda',
    get label() { return t('profile:panda'); },
    url: '/assets/panda.png',
    fallbackBg: '#E7DBFF',
    fallbackText: '#381C6E',
    get initial() { return this.label[0]; },
  },
  {
    id: 'bear',
    get label() { return t('profile:bear'); },
    url: '/assets/bear.png',
    fallbackBg: '#FFF0B3',
    fallbackText: '#4F3900',
    get initial() { return this.label[0]; },
  },
];

export function getAvatarOption(id: AvatarId): AvatarOption {
  return AVATAR_OPTIONS.find((a) => a.id === id) ?? AVATAR_OPTIONS[2];
}
