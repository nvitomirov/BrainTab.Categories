import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DesignPreview, previewScreens } from './DesignPreview';

afterEach(cleanup);

it('renders icons available in the bundled Material Symbols subset', () => {
  const icons = readFileSync('README.md', 'utf8').match(/icon_names=([\w,]+)/)?.[1].split(',');
  const { container, rerender } = render(<DesignPreview screen="home" />);
  for (const name of previewScreens) {
    rerender(<DesignPreview key={name} screen={name} />);
    for (const icon of container.querySelectorAll('.material-symbols-outlined')) {
      expect(icons, name).toContain(icon.textContent);
    }
  }
});

it('previews first visit, a full lobby, offline drafts, closed voting and tied results', () => {
  const { rerender } = render(<DesignPreview screen="home-first" />);
  expect(screen.getByRole('dialog').querySelector('input')?.value).toBe('');
  rerender(<DesignPreview screen="waiting-full" />);
  expect(screen.getAllByRole('listitem')).toHaveLength(8);
  expect(screen.queryByText('Slobodno mesto')).toBeNull();
  rerender(<DesignPreview screen="round-offline" />);
  expect(screen.getByText(/Veza je prekinuta/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Završi moj unos' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getAllByRole('textbox')).toHaveLength(7);
  rerender(<DesignPreview screen="voting-closed" />);
  expect(screen.getByText('Vreme za glasanje je isteklo.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Prihvati' }).hasAttribute('disabled')).toBe(true);
  rerender(<DesignPreview screen="results-tie" />);
  expect(screen.getByText('Izjednačeno prvo mesto')).toBeTruthy();
});

it('shows a duration label in setup and the configured seconds in the waiting room', () => {
  const { rerender } = render(<DesignPreview screen="create" />);
  expect(screen.getByText('Trajanje unosa odgovora')).toBeTruthy();
  expect(screen.getByRole('slider').getAttribute('step')).toBe('15');
  rerender(<DesignPreview screen="waiting" />);
  expect(screen.getByText('90 sekundi')).toBeTruthy();
});

it.each(['home', 'create', 'join', 'waiting', 'round', 'voting', 'results'])(
  'renders the %s design with controlled data', (name) => {
    expect(previewScreens).toContain(name);
    render(<DesignPreview screen={name} />);
    expect(screen.getByRole('main').textContent?.length).toBeGreaterThan(0);
    expect(screen.getByRole('banner').textContent).toContain('Ana');
    expect(screen.getByRole('img', { name: 'BrainTab – Zanimljiva geografija' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    if (name === 'round') {
      expect(screen.getByRole('banner').textContent).toContain('Zadato slovo');
      expect(screen.getByText('1 kategorija')).toBeTruthy();
    }
    if (name === 'voting') {
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pregled odgovora');
      expect(screen.getByText('Glasanje (20s)')).toBeTruthy();
    }
  },
);
