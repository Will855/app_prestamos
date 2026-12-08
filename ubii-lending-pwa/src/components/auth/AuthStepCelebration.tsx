import React from 'react';
import { Clock } from 'lucide-react';
import { formatUSD } from '../../utils/format';

interface AuthStepCelebrationProps {
  firstName: string;
  onFinish: () => void;
}

export function AuthStepCelebration({ firstName, onFinish }: AuthStepCelebrationProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-sm bg-ubii-warn-bg text-ubii-warn flex items-center justify-center shrink-0">
          <Clock className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div>
          <span className="ubii-badge-warn">En revisión manual</span>
          <h2 className="text-h2 text-ubii-ink mt-2">Solicitud enviada{firstName ? `, ${firstName}` : ''}</h2>
          <p className="text-meta text-ubii-muted mt-0.5">
            La mesa de control recibió tu cédula y tu selfie. Te avisaremos cuando la verificación esté lista.
          </p>
        </div>
      </div>

      <dl className="divide-y divide-ubii-border border-y border-ubii-border text-meta">
        <div className="py-2.5 flex items-center justify-between gap-4">
          <dt className="text-ubii-muted">Estado de la cuenta</dt>
          <dd className="font-semibold text-ubii-warn">En revisión manual</dd>
        </div>
        <div className="py-2.5 flex items-center justify-between gap-4">
          <dt className="text-ubii-muted">Tiempo estimado</dt>
          <dd className="font-semibold text-ubii-ink">5 a 15 minutos</dd>
        </div>
        <div className="py-2.5 flex items-center justify-between gap-4">
          <dt className="text-ubii-muted">Línea solicitada</dt>
          <dd className="ubii-num font-semibold text-ubii-ink">{formatUSD(50)} · Nivel Semilla</dd>
        </div>
      </dl>

      <button type="button" onClick={onFinish} className="ubii-btn-primary w-full">
        Ir a la sala de espera
      </button>
    </div>
  );
}
