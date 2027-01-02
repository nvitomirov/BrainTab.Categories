import { t } from '../i18n';
import React, { useState } from 'react';
import { BRAND_LOGO_URL, getAvatarOption } from '../constants/assets';
import type { AvatarId } from '../shared/gameTypes';
import { wordmarkProps, wordmarkShapes } from '../constants/brandWordmark';

export const BrandLogo: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div role="img" aria-label={t('common:logo')} className="inline-flex items-center gap-2 shrink-0">
        <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-primary text-on-primary font-display font-bold text-xl">
          M
        </span>
        <span className="font-display font-bold text-2xl text-on-surface tracking-tight">
          Mozgalo
        </span>
      </div>
    );
  }

  return (
    <svg
      role="img" aria-label={t('common:logo')} viewBox="0 0 2172 724"
      className={`max-w-full w-auto mix-blend-multiply shrink-0 ${compact ? 'h-8 md:h-10' : 'h-12 md:h-14'}`}
    >
      <title>Mozgalo</title>
      {/* Clip the original artwork between the hedgehog and the old lettering. */}
      <svg width="710" height="724" overflow="hidden">
        <image href={BRAND_LOGO_URL} width="2172" height="724" onError={() => setFailed(true)} />
      </svg>
      <g {...wordmarkProps} stroke="#1e0533">
        {wordmarkShapes.map((shape, index) => shape.type === 'path'
          ? <path key={index} d={shape.d} />
          : <circle key={index} cx={shape.cx} cy={shape.cy} r={shape.r} />)}
      </g>
    </svg>
  );
};

interface AvatarImageProps {
  avatar: AvatarId;
  alt: string;
  className?: string;
}

export const AvatarImage: React.FC<AvatarImageProps> = ({ avatar, alt, className = 'w-full h-full object-cover mix-blend-multiply' }) => {
  const [failed, setFailed] = useState(false);
  const opt = getAvatarOption(avatar);

  if (failed) {
    return (
      <div
        className="w-full h-full flex items-center justify-center font-display font-bold text-lg"
        style={{ backgroundColor: opt.fallbackBg, color: opt.fallbackText }}
        aria-label={alt}
      >
        {opt.initial}
      </div>
    );
  }

  return (
    <img
      src={opt.url}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

export const MaterialIcon: React.FC<{ name: string; className?: string }> = ({
  name,
  className = 'text-2xl',
}) => (
  <span className={`material-symbols-outlined ${className}`} aria-hidden="true">
    {name}
  </span>
);
