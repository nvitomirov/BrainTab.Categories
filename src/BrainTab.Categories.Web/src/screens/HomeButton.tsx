import { t } from '../i18n';
import { MaterialIcon } from './BrandAndAvatars';

export function HomeButton({ onBack }: { onBack: () => void }) {
  return <button
    type="button"
    onClick={onBack}
    aria-label={t('common:home')}
    className="inline-flex items-center justify-center shrink-0 w-10 h-10 rounded-full bg-pastel-lemon border border-outline-variant text-on-pastel-lemon transition-opacity duration-100 ease-out hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0 cursor-pointer"
  >
    <MaterialIcon name="arrow_back" className="text-title-lg" />
  </button>;
}
