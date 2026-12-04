// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import {
  Badge,
  Button,
  DataCell,
  Modal,
  Skeleton,
  Tabs,
  Tag,
  Toast,
  Tooltip,
} from '../../src/shared/components';
import { SidePanelShell } from '../../src/shared/SidePanelShell';
import { expectAxePass } from './axeReview';
import './domMatchers';

afterEach(cleanup);

function KeyboardTabs(): React.JSX.Element {
  const [value, setValue] = useState('chain');
  return (
    <Tabs
      items={[
        { id: 'chain', label: 'Chain' },
        { id: 'charts', label: 'Charts' },
      ]}
      value={value}
      onChange={setValue}
    />
  );
}

describe('Step 7.1 design system shell', () => {
  it('renders navigation, global status, tabs, and accessible base components', () => {
    const { container } = render(
      <SidePanelShell
        status={{
          backend: 'ok',
          auth: 'unknown',
          kite: 'warn',
          websocket: 'error',
          market: 'ok',
        }}
      >
        <Button variant="primary">Continue</Button>
        <Badge tone="up">+1.20%</Badge>
        <Tag text="LB" ariaLabel="Long build-up" />
        <Toast tone="ok">Saved</Toast>
        <Skeleton />
        <Tooltip label="Long build-up">LB</Tooltip>
        <DataCell tone="down" ariaLabel="Down 2 percent">
          −2.00%
        </DataCell>
      </SidePanelShell>,
    );

    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Global status' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Chain' })).toHaveAttribute('aria-selected', 'true');
    expect(container.textContent).toContain('Kite: Delayed');

    fireEvent.click(screen.getByRole('tab', { name: 'Charts' }));
    expect(screen.getByRole('tab', { name: 'Charts' })).toHaveAttribute('aria-selected', 'true');
  });

  it('supports modal open/close and tab keyboard movement', async () => {
    const { rerender } = render(
      <Modal open={true} title="Confirm" onClose={() => undefined}>
        <Button>Confirm</Button>
      </Modal>,
    );
    expect(screen.getByRole('dialog', { name: 'Confirm' })).toBeInTheDocument();

    rerender(
      <Modal open={false} title="Confirm" onClose={() => undefined}>
        {null}
      </Modal>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    render(<KeyboardTabs />);
    const user = userEvent.setup();
    const chain = screen.getByRole('tab', { name: 'Chain' });
    chain.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Charts' }));
    expect(screen.getByRole('tab', { name: 'Charts' })).toHaveAttribute('aria-selected', 'true');
  });

  it('passes axe on each dashboard tab during keyboard-only navigation', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SidePanelShell
        status={{
          backend: 'ok',
          auth: 'ok',
          kite: 'ok',
          websocket: 'ok',
          market: 'ok',
        }}
      >
        <main>
          <h2>Dashboard</h2>
        </main>
      </SidePanelShell>,
    );
    const names = ['Chain', 'Charts', 'AI', 'Alerts', 'Journal'];
    const chainTab = screen.getByRole('tab', { name: 'Chain' });
    chainTab.focus();
    for (const [index, name] of names.entries()) {
      const tab = screen.getByRole('tab', { name });
      expect(tab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(tab);
      await expectAxePass(container, `dashboard ${name.toLowerCase()} tab`);
      if (index < names.length - 1) await user.keyboard('{ArrowRight}');
    }
  });

  it('keeps keyboard focus inside an open modal and cycles at both ends', async () => {
    const user = userEvent.setup();
    render(
      <Modal open title="Review" onClose={() => undefined}>
        <Button>First action</Button>
        <Button>Last action</Button>
      </Modal>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Review' });
    const first = screen.getByRole('button', { name: 'Close Review' });
    const last = screen.getByRole('button', { name: 'Last action' });
    expect(document.activeElement).toBe(dialog);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(first);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(last);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(first);
  });

  it('passes axe checks on the shell', async () => {
    const { container } = render(
      <SidePanelShell
        status={{
          backend: 'ok',
          auth: 'ok',
          kite: 'ok',
          websocket: 'ok',
          market: 'ok',
        }}
      >
        <main>
          <h2>Dashboard</h2>
          <label>
            Underlying
            <input />
          </label>
        </main>
      </SidePanelShell>,
    );
    await expectAxePass(container, 'side-panel shell');
  });
});
