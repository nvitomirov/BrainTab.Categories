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
    label: 'Lisica',
    url: '/assets/fox.png',
    fallbackBg: '#FFE0B5',
    fallbackText: '#5A3100',
    initial: 'L',
  },
  {
    id: 'frog',
    label: 'Žaba',
    url: '/assets/frog.png',
    fallbackBg: '#C9F2DE',
    fallbackText: '#073B23',
    initial: 'Ž',
  },
  {
    id: 'koala',
    label: 'Koala',
    url: '/assets/koala.png',
    fallbackBg: '#CBE4FF',
    fallbackText: '#08335E',
    initial: 'K',
  },
  {
    id: 'panda',
    label: 'Panda',
    url: '/assets/panda.png',
    fallbackBg: '#E7DBFF',
    fallbackText: '#381C6E',
    initial: 'P',
  },
  {
    id: 'bear',
    label: 'Medved',
    url: '/assets/bear.png',
    fallbackBg: '#FFF0B3',
    fallbackText: '#4F3900',
    initial: 'M',
  },
];

export function getAvatarOption(id: AvatarId): AvatarOption {
  return AVATAR_OPTIONS.find((a) => a.id === id) ?? AVATAR_OPTIONS[2];
}
