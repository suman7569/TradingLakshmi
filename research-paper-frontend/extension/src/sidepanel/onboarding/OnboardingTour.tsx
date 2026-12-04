import { useState } from 'react';
import { Modal } from '../../shared/components';

export const ONBOARDING_KEY = 'ui.onboarding.completed';

const steps = [
  'This tool explains option-chain data. It never places orders.',
  'Your Kite and vault keys stay encrypted in this browser.',
  'Start by reviewing account setup, then connect Kite and unlock the vault.',
  'Choose an underlying and expiry, then use the 60-second tour to explore the dashboard.',
];

export function OnboardingTour({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): React.JSX.Element | null {
  const [step, setStep] = useState(0);
  if (!open) return null;
  const complete = (): void => {
    localStorage.setItem(ONBOARDING_KEY, 'completed');
    onClose();
  };
  return (
    <Modal open title={`Welcome tour ${step + 1} of ${steps.length}`} onClose={complete}>
      <p role="status">{steps[step]}</p>
      <div className="actions">
        {step > 0 ? (
          <button type="button" className="button" onClick={() => setStep((value) => value - 1)}>
            Back
          </button>
        ) : null}
        {step < steps.length - 1 ? (
          <button
            type="button"
            className="button button-primary"
            onClick={() => setStep((value) => value + 1)}
          >
            Next
          </button>
        ) : (
          <button type="button" className="button button-primary" onClick={complete}>
            Finish
          </button>
        )}
      </div>
    </Modal>
  );
}
