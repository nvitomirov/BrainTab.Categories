import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PlayerProfile } from '../api/profile';
import { AVATAR_OPTIONS } from '../constants/assets';
import { t } from '../i18n';
import { AvatarImage, MaterialIcon } from '../screens/BrandAndAvatars';
import { LanguageSelector } from './LanguageSelector';

interface ProfileDialogProps {
  profile: PlayerProfile;
  invitation: ReactNode;
  onChange: (profile: PlayerProfile) => void;
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
  error: string | null;
}

export function ProfileDialog({ profile, invitation, onChange, onClose, onSave, saving, error }: ProfileDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);

  useLayoutEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else node.open = true;
    input.current?.focus();
    return () => node.close?.();
  }, []);

  function close() {
    dialog.current?.close?.();
    onClose();
  }

  return <dialog ref={dialog} aria-labelledby="profile-title"
    aria-describedby={invitation ? 'profile-invitation' : undefined}
    onCancel={event => { event.preventDefault(); if (!saving) close(); }}
    className="lined-paper m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md rounded-lg border-2 border-outline-variant p-4 sm:p-6 text-on-surface backdrop:bg-on-surface/40">
    <form noValidate className="flex flex-col gap-5" onSubmit={event => {
      event.preventDefault();
      if (!profile.nickname.trim()) {
        setInvalid(true);
        input.current?.focus();
      } else if (!saving) onSave();
    }}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-headline text-headline-md" id="profile-title">{t('profile:title')}</h2>
          <p className="font-label text-label-sm text-on-surface-variant">{t('profile:firstVisit')}</p>
        </div>
        <button type="button" aria-label={t('profile:close')} disabled={saving} onClick={close}
          className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-surface-container">
          <MaterialIcon name="close" />
        </button>
      </div>
      {invitation && <div id="profile-invitation">{invitation}</div>}
      <LanguageSelector />
      <div>
        <label htmlFor="nickname" className="flex justify-between items-center gap-2 font-label text-label-lg">
          {t('profile:nickname')}
          <span className="text-label-sm text-on-surface-variant">{t('profile:required')}</span>
        </label>
        <input id="nickname" ref={input} required maxLength={24} autoComplete="nickname"
          placeholder={t('profile:nicknameExample')} value={profile.nickname}
          aria-invalid={invalid} aria-describedby={invalid ? 'nickname-error' : undefined}
          onChange={event => {
            onChange({ ...profile, nickname: event.target.value });
            if (event.target.value.trim()) setInvalid(false);
          }}
          className="mt-1 w-full rounded-md bg-surface-container-lowest border border-outline-variant px-4 py-3 text-body-lg aria-invalid:border-error" />
        {invalid && <p id="nickname-error" role="alert" className="text-error text-body-md">{t('profile:missingNickname')}</p>}
      </div>
      <fieldset>
        <legend className="font-label text-label-lg">{t('profile:avatarGroup')}</legend>
        <div className="grid grid-cols-5 gap-2 pt-2">
          {AVATAR_OPTIONS.map(option => <label key={option.id} className="mx-auto w-full max-w-14 cursor-pointer">
            <input type="radio" className="peer sr-only" name="avatar" value={option.id}
              aria-label={option.label} checked={profile.avatar === option.id}
              onChange={() => onChange({ ...profile, avatar: option.id })} />
            <span className="block aspect-square overflow-hidden rounded-full border border-outline-variant bg-surface-variant peer-checked:ring-2 peer-checked:ring-primary peer-checked:ring-offset-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4">
              <AvatarImage avatar={option.id} alt="" />
            </span>
          </label>)}
        </div>
      </fieldset>
      {error && <p role="alert" className="text-body-md text-error">{error}</p>}
      <button type="submit" disabled={saving} className="game-action bg-pastel-mint text-on-pastel-mint">
        <MaterialIcon name="check" className="text-title-lg" />
        <span aria-live="polite">{t(saving ? 'profile:saving' : 'profile:save')}</span>
      </button>
    </form>
  </dialog>;
}
