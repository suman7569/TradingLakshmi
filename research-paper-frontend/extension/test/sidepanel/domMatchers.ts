// The few DOM matchers the component tests need (instead of another dependency).
import { expect } from 'vitest';

interface DomMatchers<R = unknown> {
  toBeInTheDocument(): R;
  toHaveAttribute(name: string, value?: string): R;
  toBeDisabled(): R;
  toHaveValue(value: string): R;
  toBeChecked(): R;
  toHaveTextContent(text: string): R;
}

declare module 'vitest' {
  /* eslint-disable @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unused-vars --
     must match vitest's own declaration (two type parameters) to merge */
  interface Matchers<
    R extends void | Promise<void> = void | Promise<void>,
    T = unknown,
  > extends DomMatchers<R> {}
  /* eslint-enable @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unused-vars */
}

const el = (received: unknown): Element => {
  if (!(received instanceof Element)) throw new Error('expected a DOM element');
  return received;
};

expect.extend({
  toBeInTheDocument(received: unknown) {
    const pass = received instanceof Element && received.ownerDocument.contains(received);
    return { pass, message: () => `expected element ${pass ? 'not ' : ''}to be in the document` };
  },
  toHaveAttribute(received: unknown, name: string, value?: string) {
    const actual = el(received).getAttribute(name);
    const pass = value === undefined ? actual !== null : actual === value;
    return { pass, message: () => `expected ${name}=${String(value)}, got ${String(actual)}` };
  },
  toBeDisabled(received: unknown) {
    const pass = (el(received) as HTMLButtonElement).disabled;
    return { pass, message: () => `expected element ${pass ? 'not ' : ''}to be disabled` };
  },
  toHaveValue(received: unknown, value: string) {
    const actual = (el(received) as HTMLInputElement).value;
    return { pass: actual === value, message: () => `expected value ${value}, got ${actual}` };
  },
  toBeChecked(received: unknown) {
    const pass = (el(received) as HTMLInputElement).checked;
    return { pass, message: () => `expected checkbox ${pass ? 'not ' : ''}to be checked` };
  },
  toHaveTextContent(received: unknown, text: string) {
    const actual = el(received).textContent;
    return { pass: actual.includes(text), message: () => `expected text "${text}" in "${actual}"` };
  },
});
