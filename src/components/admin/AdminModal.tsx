import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AdminIcon } from './AdminIcon';

interface AdminModalProps {
  open: boolean;
  title: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'default' | 'danger';
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Small, dependency-free dialog shared by admin islands. It always portals to
 * the body so the admin shell's transforms/overflow can never clip it.
 */
export default function AdminModal({
  open,
  title,
  description,
  size = 'md',
  tone = 'default',
  children,
  footer,
  onClose,
}: AdminModalProps) {
  const [mounted, setMounted] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open || !mounted) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      const preferred =
        panel?.querySelector<HTMLElement>('[data-autofocus]') ??
        panel?.querySelector<HTMLElement>(`.admin-modal-body ${FOCUSABLE}`) ??
        panel?.querySelector<HTMLElement>(FOCUSABLE);
      preferred?.focus();
    }, 40);

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [mounted, onClose, open]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      className="admin-modal-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        aria-describedby={description ? descriptionId : undefined}
        aria-labelledby={titleId}
        aria-modal="true"
        className={`admin-modal admin-modal--${size}${tone === 'danger' ? ' admin-modal--danger' : ''}`}
        ref={panelRef}
        role="dialog"
      >
        <header className="admin-modal-head">
          <div>
            <h2 className="admin-modal-title" id={titleId}>
              {title}
            </h2>
            {description && (
              <p className="admin-modal-description" id={descriptionId}>
                {description}
              </p>
            )}
          </div>
          <button
            aria-label="关闭对话框"
            className="admin-icon-btn"
            onClick={onClose}
            type="button"
          >
            <AdminIcon name="x" />
          </button>
        </header>
        <div className="admin-modal-body">{children}</div>
        {footer && <footer className="admin-modal-footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
