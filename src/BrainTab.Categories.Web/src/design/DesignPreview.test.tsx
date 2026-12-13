import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DesignPreview, previewScreens } from './DesignPreview';

afterEach(cleanup);
it.each(['home', 'create', 'join', 'waiting', 'round', 'voting', 'results'])(
  'renders the %s design with controlled data', (name) => {
    expect(previewScreens).toContain(name);
    render(<DesignPreview screen={name} />);
    expect(screen.getByRole('main').textContent?.length).toBeGreaterThan(0);
  },
);
