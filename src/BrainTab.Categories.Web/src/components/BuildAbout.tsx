import {useTranslation} from 'react-i18next';
import {t} from '../i18n';

interface BuildAboutProps { marker?: string }

export function BuildAbout({marker=import.meta.env.VITE_BUILD_IDENTITY as string}: BuildAboutProps) {
  useTranslation();
  const parts=String(marker??'').split('|');
  const valid=parts.length===6&&parts[0]==='braintab-build:v1';
  const version=(value:string)=>value&&/^(?:unknown|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/.test(value)?value:'unknown';
  const release=valid?version(parts[2]):'unknown', frontend=valid?version(parts[4]):'unknown';
  const revision=valid&&/^[a-f0-9]{40}$/.test(parts[1])?parts[1]:'unknown';
  const candidate=valid&&parts[5]==='candidate'&&revision!=='unknown';
  return <details className="text-label-sm text-on-surface-variant text-center">
    <summary className="cursor-pointer">{t('profile:aboutBuild')}</summary>
    <p>{t('profile:versionInfo',{productVersion:release,frontendVersion:frontend})}</p>
    <p>{t(candidate?'profile:candidateBuild':'profile:developmentBuild')}</p>
    <p className="break-all">{t('profile:revisionLabel')} <code>{revision}</code></p>
  </details>;
}
