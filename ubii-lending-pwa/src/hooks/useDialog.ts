import { useEffect, useRef } from 'react';

/**
 * Comportamiento comun de modales y drawers.
 *
 * - `Escape` cierra SOLO el overlay de mas arriba (los modales pueden anidarse:
 *   simulador -> registrar cuenta).
 * - El scroll del documento se bloquea mientras haya un overlay abierto.
 */
type CloseHandler = () => void;

const stack: Array<{ id: number; close: CloseHandler }> = [];
let nextId = 0;
let lockCount = 0;
let savedOverflow = '';

const handleKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || stack.length === 0) return;
  event.preventDefault();
  stack[stack.length - 1].close();
};

export function useDialog(isOpen: boolean, onClose: CloseHandler): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) return;

    const entry = { id: ++nextId, close: () => closeRef.current() };
    stack.push(entry);

    if (lockCount === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    lockCount += 1;
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      const index = stack.indexOf(entry);
      if (index >= 0) stack.splice(index, 1);
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) document.body.style.overflow = savedOverflow;
      if (stack.length === 0) document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);
}
