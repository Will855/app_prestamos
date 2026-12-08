import React from 'react';

/**
 * Monograma de Ubii: dos eslabones (doble arco) entrelazados.
 * Hereda el color del texto: verde institucional sobre papel, o claro sobre
 * la Libreta de Cupo.
 */
export const UbiiMark: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 512 512"
    fill="none"
    stroke="currentColor"
    strokeWidth="56"
    strokeLinecap="round"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <path d="M68 113v165a135 135 0 0 0 270 0V113" />
    <path d="M174 399V234a135 135 0 0 1 270 0v165" />
  </svg>
);

export const UbiiLogo: React.FC<{ className?: string; tone?: 'ink' | 'light' }> = ({
  className = '',
  tone = 'ink',
}) => (
  <span className={`inline-flex items-center gap-2 ${className}`}>
    <UbiiMark className={`w-7 h-7 ${tone === 'light' ? 'text-ubii-ground' : 'text-ubii-accent'}`} />
    <span
      className={`text-[1.125rem] font-bold tracking-tight ${
        tone === 'light' ? 'text-ubii-ground' : 'text-ubii-ink'
      }`}
      translate="no"
    >
      Ubii
    </span>
  </span>
);
