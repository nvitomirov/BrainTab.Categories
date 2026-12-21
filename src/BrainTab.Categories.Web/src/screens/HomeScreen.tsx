import { Trans } from 'react-i18next';
import { useRef, useState } from 'react';
import type { PlayerProfile } from '../api/profile';
import { GameLayout, ProfileChip } from '../components/GameLayout';
import { ProfileDialog } from '../components/ProfileDialog';
import { LanguageSelector } from '../components/LanguageSelector';
import { t } from '../i18n';
import { BrandLogo, MaterialIcon } from './BrandAndAvatars';

export type Destination = '/create' | '/join' | 'resume';

interface HomeScreenProps {
  profile: PlayerProfile;
  profileReadOnly: boolean;
  onProfileChange: (profile: PlayerProfile) => void;
  invitedRoomCode: string | null;
  onContinue: (next: Destination) => void;
  saving?: boolean;
  error?: string | null;
}

export function HomeScreen({ profile, profileReadOnly, onProfileChange, invitedRoomCode, onContinue,
  saving = false, error = null }: HomeScreenProps) {
  const [destination, setDestination] = useState<Destination | null>(profileReadOnly ? null : 'resume');
  const profileButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const dialogOpen = !profileReadOnly && destination !== null;

  function choose(next: Destination, button: HTMLButtonElement) {
    opener.current = button;
    if (profileReadOnly) onContinue(next);
    else setDestination(next);
  }

  const invitation = invitedRoomCode && (
    <div className="flex items-start gap-2 rounded-lg bg-secondary-container p-4 text-on-secondary-container wrap-anywhere">
      <MaterialIcon name="mail" className="shrink-0 text-title-lg" />
      <div>
        <p className="text-label-lg">
          <Trans ns="profile" i18nKey="invited" values={{ code: invitedRoomCode }} components={{ code: <bdi className="font-mono" /> }} />
        </p>
        <p className="text-body-md">{t('profile:inviteHint')}</p>
      </div>
    </div>
  );

  return <GameLayout homeActions={
    <div className="relative flex items-center justify-end gap-gutter-sm pb-2">
      <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-surface-container-low border border-outline-variant px-2 py-1 text-label-sm text-on-surface-variant">
        <MaterialIcon name="group" className="text-body-md" />{t('profile:playerRange')}
      </span>
      {!dialogOpen && <LanguageSelector compact />}
      {profileReadOnly ? <ProfileChip player={profile} /> :
        <button ref={profileButton} type="button" aria-haspopup="dialog" onClick={event => choose('resume', event.currentTarget)}
          className="flex items-center gap-1 rounded-full bg-pastel-lemon border border-outline-variant px-3 py-2 text-on-pastel-lemon text-label-lg">
          <MaterialIcon name="person_add" className="text-title-md" />{t('profile:title')}
        </button>}
    </div>
  }>
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6">
      <div className="flex flex-col items-center gap-1 text-center">
        <BrandLogo />
        <h1 className="mt-2 font-display text-display-lg-mobile md:text-display-lg text-balance">{t('profile:headline')}</h1>
        <p className="font-title text-title-lg md:text-headline-md text-balance">{t('profile:subtitle')}</p>
        <p className="mt-2 text-body-lg text-on-surface-variant text-pretty">{t('profile:rules')}</p>
      </div>
      {!dialogOpen && invitation}
      {!dialogOpen && error && <p role="alert" className="text-error">{error}</p>}
      <div className="flex flex-col sm:flex-row gap-2">
        <button type="button" className="game-action sm:flex-1 bg-pastel-mint text-on-pastel-mint"
          onClick={event => choose(invitedRoomCode ? '/join' : '/create', event.currentTarget)}>
          <MaterialIcon name="add_circle" className="text-title-lg" />
          <span>{invitedRoomCode ? t('profile:continueInvite', { effectiveInviteCode: invitedRoomCode }) : t('common:create')}</span>
        </button>
        <button type="button" className="game-action sm:flex-1 bg-pastel-sky text-on-pastel-sky" onClick={event => choose('/join', event.currentTarget)}>
          <MaterialIcon name="login" className="text-title-lg" />
          {t('profile:join')}
        </button>
      </div>
    </main>
    <footer className="border-t border-outline-variant pt-2 text-label-sm text-on-surface-variant">{t('profile:letters')}</footer>
    {dialogOpen && <ProfileDialog profile={profile} invitation={invitation} onChange={onProfileChange} error={error} saving={saving}
      onSave={() => onContinue(destination)}
      onClose={() => { setDestination(null); (opener.current ?? profileButton.current)?.focus(); }} />}
  </GameLayout>;
}
