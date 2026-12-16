import { Component, type PropsWithChildren } from 'react';
import { t } from '../i18n';
import { reportError } from './globalErrors';

export class ErrorBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(reason: unknown) {
    reportError('app.render_failed', reason);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="lined-paper max-w-md mx-auto rounded-lg p-6">
      <h1 role="alert" className="font-headline text-headline-lg">{t('common:unexpectedError')}</h1>
      <p className="my-4">{t('common:recover')}</p>
      <div className="flex gap-4 items-center">
        <button type="button" className="rounded-full bg-pastel-mint px-5 py-3"
          onClick={() => this.setState({ failed: false })}>{t('common:retry')}</button>
        <a className="underline" href="/">{t('common:home')}</a>
      </div>
    </main>;
  }
}
