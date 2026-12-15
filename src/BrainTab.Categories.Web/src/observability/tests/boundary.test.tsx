import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../ErrorBoundary';
import { installGlobalErrors } from '../globalErrors';
import { logger } from '../logger';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('deduplicates an exception and releases window listeners', () => {
  const emit = vi.spyOn(logger, 'error').mockImplementation(() => {});
  const stop = installGlobalErrors();
  const reason = new Error('private');
  const event = () => Object.assign(new Event('unhandledrejection'), { reason });
  window.dispatchEvent(event());
  window.dispatchEvent(event());
  stop();
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error() }));
  expect(emit.mock.calls).toEqual([['app.unhandled_rejection']]);
});

it('renders a translated fallback, reports once and allows retry', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const emit = vi.spyOn(logger, 'error').mockImplementation(() => {});
  let broken = true;
  function Child() {
    if (broken) throw new Error('private');
    return <p>OK</p>;
  }
  render(<ErrorBoundary><Child /></ErrorBoundary>);
  expect(screen.getByRole('alert').textContent).toContain('Nešto je pošlo po zlu.');
  expect(document.body.textContent).not.toContain('private');
  expect(emit).toHaveBeenCalledWith('app.render_failed');
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovo' }));
  expect(screen.getByText('OK')).toBeTruthy();
});
