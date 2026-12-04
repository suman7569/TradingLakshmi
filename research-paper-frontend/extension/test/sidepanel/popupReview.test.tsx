// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/popup/App';
import { expectAxePass } from './axeReview';

afterEach(cleanup);

describe('popup screen review', () => {
  it('passes axe on the popup status and app-launch screen', async () => {
    const { container } = render(<App />);
    await expectAxePass(container, 'popup');
    expect(container.textContent).toContain('Open app');
  });
});
