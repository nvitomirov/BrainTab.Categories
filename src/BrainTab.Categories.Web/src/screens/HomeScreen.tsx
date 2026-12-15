import { Trans } from 'react-i18next';
import { t } from '../i18n';
import React, { useRef, useState } from 'react';
import { AVATAR_OPTIONS } from '../constants/assets';
import type { PlayerProfile } from '../api/profile';
import type { AvatarId } from '../shared/gameTypes';
import { AvatarImage, BrandLogo, MaterialIcon } from './BrandAndAvatars';

interface HomeScreenProps {
  profile: PlayerProfile;
  profileReadOnly?: boolean;
  onProfileChange: (profile: PlayerProfile) => void;
  invitedRoomCode: string | null;
  onGoCreate: () => void;
  onGoJoin: () => void;
  onJoinInvited: (code: string) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  profile,
  profileReadOnly = false,
  onProfileChange,
  invitedRoomCode,
  onGoCreate,
  onGoJoin,
  onJoinInvited,
}) => {
  const [nicknameError, setNicknameError] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const effectiveInviteCode = invitedRoomCode;
  const hasName = profile.nickname.trim().length > 0;

  const validateAndRun = (action: () => void) => {
    if (!hasName) {
      setNicknameError(true);
      inputRef.current?.focus();
      return;
    }
    setNicknameError(false);
    action();
  };

  const handleNicknameChange = (value: string) => {
    onProfileChange({ ...profile, nickname: value });
    if (value.trim().length > 0 && nicknameError) {
      setNicknameError(false);
    }
  };

  const handleSelectAvatar = (avatar: AvatarId) => {
    onProfileChange({ ...profile, avatar });
  };

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-6">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BrandLogo />
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-surface-container-low border border-outline-variant px-2.5 py-1 font-label text-label-sm text-on-surface-variant shrink-0 whitespace-nowrap">
          <MaterialIcon name="group" className="text-body-md" />
          <span>{t('profile:playerRange')}</span>
        </span>
      </header>

      <main className="grid grid-cols-1 md:grid-cols-12 gap-6 md:gap-8 flex-1 items-center">
        <div className="md:col-span-6 flex flex-col gap-6">
          <section className="flex flex-col gap-2">
            <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface text-balance">
              {t('profile:headline')}
            </h1>
            <p className="font-body text-body-lg text-on-surface-variant text-pretty">
              {t('profile:rules')}
            </p>
          </section>

          {effectiveInviteCode && (
            <div className="rounded-lg bg-secondary-container text-on-secondary-container p-4 flex items-start gap-2">
              <MaterialIcon name="mail" className="text-title-lg shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-lg">
                  <Trans ns="profile" i18nKey="invited" values={{ code: effectiveInviteCode }} components={{ code: <span className="font-mono text-mono-md" /> }} />
                </span>
                <p className="font-body text-body-md">
                  {t('profile:inviteHint')}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() =>
                validateAndRun(() => {
                  if (effectiveInviteCode) {
                    onJoinInvited(effectiveInviteCode);
                  } else {
                    onGoCreate();
                  }
                })
              }
              aria-disabled={!hasName}
              className={`w-full sm:flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-pastel-mint text-on-pastel-mint border border-outline-variant px-6 py-3.5 font-label text-label-lg transition-opacity duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 whitespace-nowrap ${
                hasName ? 'hover:opacity-90 cursor-pointer' : 'opacity-50 cursor-not-allowed'
              }`}
            >
              <MaterialIcon name={effectiveInviteCode ? 'login' : 'add_circle'} className="text-title-lg" />
              <span>{effectiveInviteCode ? t('profile:continueInvite', { effectiveInviteCode }) : t('common:create')}</span>
            </button>

            <button
              type="button"
              onClick={() => validateAndRun(onGoJoin)}
              aria-disabled={!hasName}
              className={`w-full sm:flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-pastel-sky text-on-pastel-sky border border-outline-variant px-6 py-3.5 font-label text-label-lg transition-opacity duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 whitespace-nowrap ${
                hasName ? 'hover:opacity-90 cursor-pointer' : 'opacity-50 cursor-not-allowed'
              }`}
            >
              <MaterialIcon name="login" className="text-title-lg" />
              <span>{t('profile:join')}</span>
            </button>
          </div>
        </div>

        <article className="md:col-span-6 bg-transparent p-4 md:p-6 flex flex-col gap-4">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-title text-title-md text-on-surface">{t('profile:title')}</h2>
            <span className="font-label text-label-sm text-primary">
              {profile.nickname.trim() ? t('profile:ready') : t('profile:firstVisit')}
            </span>
          </header>

          <label className="w-full flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-lg text-on-surface">{t('profile:nickname')}</span>
              <span className="font-label text-label-sm text-on-surface-variant">{t('profile:required')}</span>
            </div>
            <input
              ref={inputRef}
              type="text"
              required
              maxLength={24}
              disabled={profileReadOnly}
              value={profile.nickname}
              onChange={(e) => handleNicknameChange(e.target.value)}
              placeholder={t('profile:nicknameExample')}
              aria-invalid={nicknameError ? 'true' : undefined}
              className={`w-full rounded-md bg-surface-container-lowest border px-4 py-3 font-body text-body-lg text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none ${
                nicknameError ? 'border-error' : 'border-outline-variant'
              }`}
            />
            {nicknameError && (
              <span role="alert" className="font-label text-label-sm text-error">
                {t('profile:missingNickname')}
              </span>
            )}
          </label>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-lg text-on-surface">{t('profile:optionalAvatar')}</span>
              <span className="font-body text-body-md text-on-surface-variant">{t('profile:chooseAvatar')}</span>
            </div>
            <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label={t('profile:avatarGroup')}>
              {AVATAR_OPTIONS.map((opt) => {
                const selected = profile.avatar === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={opt.label}
                    disabled={profileReadOnly}
                    onClick={() => handleSelectAvatar(opt.id)}
                    className={
                      selected
                        ? 'w-14 h-14 mx-auto rounded-full overflow-hidden border-2 border-primary bg-surface-variant ring-2 ring-primary ring-offset-2 ring-offset-surface transition-transform duration-100 ease-out focus-visible:outline-none cursor-pointer'
                        : 'w-14 h-14 mx-auto rounded-full overflow-hidden border border-outline-variant bg-surface-container-low transition-transform duration-100 ease-out hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer'
                    }
                  >
                    <AvatarImage avatar={opt.id} alt={t('common:avatar', { name: opt.label })} />
                  </button>
                );
              })}
            </div>
          </div>
        </article>
      </main>

      <footer className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant">
        <span className="font-body text-body-md text-on-surface-variant">
          {t('profile:letters')}
        </span>

      </footer>
    </div>
  );
};
