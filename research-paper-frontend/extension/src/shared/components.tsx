import {
  Component,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useDialogFocus(open: boolean, onEscape?: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      previousFocus.current?.focus();
    };
  }, [open]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscape?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = event.currentTarget;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(focusableSelector)].filter(
        (element) => element.closest('[hidden], [inert], [aria-hidden="true"]') === null,
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === undefined || last === undefined) {
        event.preventDefault();
        dialog.focus();
      } else if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog)
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || document.activeElement === dialog)
      ) {
        event.preventDefault();
        first.focus();
      }
    },
    [onEscape],
  );
  return { dialogRef, onKeyDown };
}

export function Button({
  variant = 'secondary',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
}): React.JSX.Element {
  return <button {...props} className={`button button-${variant} ${props.className ?? ''}`} />;
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return <input {...props} className={`input ${props.className ?? ''}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>): React.JSX.Element {
  return <select {...props} className={`select ${props.className ?? ''}`} />;
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'up' | 'down' | 'warn';
  children: ReactNode;
}): React.JSX.Element {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Tag({ text, ariaLabel }: { text: string; ariaLabel: string }): React.JSX.Element {
  return (
    <span className="tag" aria-label={ariaLabel}>
      {text}
    </span>
  );
}

export function Toast({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'ok' | 'error';
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className={`toast toast-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function Modal({
  open,
  title,
  children,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
}): React.JSX.Element | null {
  const { dialogRef, onKeyDown } = useDialogFocus(open, onClose);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={() => {
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        onKeyDown={onKeyDown}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Tabs({
  items,
  value,
  onChange,
}: {
  items: readonly { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}): React.JSX.Element {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className="tabs" role="tablist" aria-label="Dashboard sections">
      {items.map((item, index) => (
        <button
          key={item.id}
          ref={(node) => {
            refs.current[index] = node;
          }}
          type="button"
          role="tab"
          id={`tab-${item.id}`}
          aria-selected={value === item.id}
          aria-controls={`panel-${item.id}`}
          tabIndex={value === item.id ? 0 : -1}
          onClick={() => {
            onChange(item.id);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            const next = (index + direction + items.length) % items.length;
            const itemAtNext = items[next];
            if (itemAtNext === undefined) return;
            onChange(itemAtNext.id);
            refs.current[next]?.focus();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Skeleton({ label = 'Loading' }: { label?: string }): React.JSX.Element {
  return (
    <div className="skeleton" role="status" aria-label={label}>
      <span className="skeleton-line" />
      <span className="skeleton-line skeleton-short" />
    </div>
  );
}

export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): React.JSX.Element {
  const [id] = useState(() => `tooltip-${Math.random().toString(36).slice(2)}`);
  return (
    <span className="tooltip" aria-describedby={id}>
      {children}
      <span className="tooltip-content" role="tooltip" id={id}>
        {label}
      </span>
    </span>
  );
}

export function DataCell({
  children,
  tone,
  ariaLabel,
}: {
  children: ReactNode;
  tone?: 'up' | 'down';
  ariaLabel?: string;
}): React.JSX.Element {
  return (
    <span
      className={`data-cell${tone === undefined ? '' : ` data-cell-${tone}`}`}
      aria-label={ariaLabel}
    >
      {children}
    </span>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override render(): ReactNode {
    if (this.state.error !== null)
      return (
        <main className="error-boundary" role="alert">
          <h1>Option Chain Learning Tool</h1>
          <p>Something went wrong while rendering this screen.</p>
          <p className="muted">{this.state.error.message}</p>
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload
          </Button>
        </main>
      );
    return this.props.children;
  }
}
