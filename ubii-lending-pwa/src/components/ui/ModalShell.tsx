import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** `md` (28rem) para flujos de prestatario, `lg` (42rem) para la mesa de control. */
  size?: 'sm' | 'md' | 'lg';
  /** Clases del cuerpo: por defecto con padding; `p-0` para visores a sangre. */
  bodyClassName?: string;
}

const SIZE_CLASS: Record<NonNullable<ModalShellProps['size']>, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-2xl',
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Contenedor unico de modales y hojas inferiores.
 *
 * - Blanco con borde de 1 px (sin glassmorphism) y la unica sombra del sistema.
 * - `Escape` cierra, el foco queda dentro mientras esta abierto y vuelve al
 *   control que lo abrio.
 * - `overscroll-behavior: contain` evita que el scroll se encadene al fondo.
 */
export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  icon,
  children,
  size = 'md',
  bodyClassName = 'ubii-modal-body',
}) => {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useDialog(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const panel = panelRef.current;
    const opener = document.activeElement as HTMLElement | null;
    openerRef.current = opener && opener !== document.body ? opener : null;

    // No se roba el foco si un campo ya lo tiene (por ejemplo, el codigo OTP).
    if (panel && (!document.activeElement || !panel.contains(document.activeElement))) {
      panel.focus({ preventScroll: true });
    }

    return () => {
      openerRef.current?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !panelRef.current) return;
    const focusables = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey && (active === first || active === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // Portal a <body>: un modal anidado (por ejemplo, registrar cuenta dentro
  // del simulador) no debe quedar recortado por el panel que lo contiene.
  return createPortal(
    <div className="ubii-backdrop">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={`ubii-modal ${SIZE_CLASS[size]}`}
      >
        <div className="ubii-sheet-handle" aria-hidden="true" />
        <div className="ubii-modal-header">
          <div className="flex items-start gap-2.5 min-w-0">
            {icon && (
              <span className="mt-0.5 text-ubii-accent shrink-0" aria-hidden="true">
                {icon}
              </span>
            )}
            <div className="min-w-0">
              <h2 id={titleId} className="ubii-modal-title">
                {title}
              </h2>
              {subtitle && <p className="ubii-meta mt-0.5">{subtitle}</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} className="ubii-icon-btn -m-2 shrink-0" aria-label="Cerrar">
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div className={bodyClassName}>{children}</div>
      </div>
    </div>,
    document.body
  );
};
