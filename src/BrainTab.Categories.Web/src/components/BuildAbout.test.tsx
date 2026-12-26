import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, expect, it} from 'vitest';
import {setLanguage} from '../i18n';
import {BuildAbout} from './BuildAbout';

afterEach(async()=>{ cleanup(); await setLanguage(null); });

it('shows separate public product and frontend versions and local revision in an accessible disclosure', async()=>{
  await setLanguage('en');
  render(<BuildAbout marker={'braintab-build:v1|'+ 'a'.repeat(40)+'|0.1.0|0.1.0|0.1.1|development'} />);
  expect(screen.getByText('About this build').tagName).toBe('SUMMARY');
  expect(screen.getByText('Product 0.1.0 · Frontend 0.1.1')).toBeTruthy();
  expect(screen.getByText('Development build')).toBeTruthy();
  expect(screen.getByText('a'.repeat(40))).toBeTruthy();
});
it('uses localized candidate labeling without claiming a published release',async()=>{
  await setLanguage('sr-Latn');
  render(<BuildAbout marker={'braintab-build:v1|'+ 'b'.repeat(40)+'|0.1.0|0.1.0|0.1.1|candidate'} />);
  expect(screen.getByText('O ovom buildu')).toBeTruthy();
  expect(screen.getByText('Proizvod 0.1.0 · Frontend 0.1.1')).toBeTruthy();
  expect(screen.getByText('Build sa revizijom')).toBeTruthy();
});
