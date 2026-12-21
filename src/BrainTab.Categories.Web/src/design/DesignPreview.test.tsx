import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DesignPreview, previewScreens } from './DesignPreview';
import { setLanguage } from '../i18n';

afterEach(cleanup);

it('renders all seven screens in English while preserving game content', async () => {
  await setLanguage('en');
  try {
    const { rerender } = render(<DesignPreview screen="home" />);
    for (const [name, heading] of Object.entries({
      home: 'Categories', create: 'Create a room', join: 'Join a room', waiting: 'Lobby',
      round: 'Round letter', voting: 'Review answers', results: 'Round results',
    })) {
      rerender(<DesignPreview key={name} screen={name} />);
      expect(screen.getByRole('heading', { level: 1 }).textContent?.trim(), name).toBe(heading);
      expect(screen.getByRole('img', { name: 'BrainTab – Categories' })).toBeTruthy();
      const language = within(screen.getByRole('banner')).getByRole('combobox', { name: 'Language' });
      expect(language.querySelector('[data-flag="GB"]'), name).toBeTruthy();
      const inRoom = ['waiting', 'round', 'voting', 'results'].includes(name);
      expect(!!within(screen.getByRole('banner')).queryByRole('button', { name: 'Room options' }), name).toBe(inRoom);
      if (name === 'create') {
        expect(screen.getByRole('slider', { name: 'Answer time in seconds' })).toBeTruthy();
        expect(screen.getByRole<HTMLInputElement>('radio', { name: 'English' }).checked).toBe(true);
        expect(screen.getByText('A–Z · 26 letters')).toBeTruthy();
      }
      if (name === 'waiting') expect(screen.getByText('90 seconds')).toBeTruthy();
      if (name === 'round') {
        expect(screen.getByText('Grad')).toBeTruthy();
        expect(screen.getByDisplayValue('Beograd')).toBeTruthy();
        expect(screen.getByText('1 category')).toBeTruthy();
      }
      if (name === 'voting') expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy();
    }
    rerender(<DesignPreview screen="results-tie" />);
    expect(screen.getByText('Ana and Iva share first place with 10 points each.')).toBeTruthy();
  } finally {
    cleanup();
    await setLanguage(null);
  }
});

it('updates the whole preview when the player switches language in the header', async () => {
  render(<DesignPreview screen="round" />);
  const answer = screen.getByDisplayValue('Beograd');
  try {
    fireEvent.click(screen.getByRole('combobox', { name: 'Jezik' }));
    fireEvent.click(screen.getByRole('option', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Round letter');
    expect(screen.getByDisplayValue('Beograd')).toBe(answer);
  } finally {
    cleanup();
    await setLanguage(null);
  }
});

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
    const header = within(screen.getByRole('banner'));
    const language = header.getByRole('combobox', { name: 'Jezik' });
    expect(language.querySelector('[data-flag="RS"]')).toBeTruthy();
    fireEvent.click(language);
    expect(header.getAllByRole('option').map(option => option.lang)).toEqual(['sr-Latn', 'en']);
    expect(header.getByRole('option', { selected: true }).lang).toBe('sr-Latn');
    fireEvent.keyDown(language, { key: 'Escape' });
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
