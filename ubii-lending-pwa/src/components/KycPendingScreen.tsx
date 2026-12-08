import React, { useState } from 'react';
import {
  Clock,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  LogOut,
  Camera,
  ArrowRight,
  Check,
} from 'lucide-react';
import { authService } from '../services/authService';
import { CameraCaptureModal } from './CameraCaptureModal';
import { UbiiLogo } from './ui/Logo';
import { getDeviceFingerprint, getClientIpAddress } from '../utils/fingerprint';

interface KycPendingScreenProps {
  user: any;
  onKycApproved: () => void;
  onLogout: () => void;
  onResubmitKyc?: () => void;
}

export function KycPendingScreen({ user, onKycApproved, onLogout, onResubmitKyc }: KycPendingScreenProps) {
  const [isChecking, setIsChecking] = useState(false);
  const [isResubmitting, setIsResubmitting] = useState(false);

  // Re-submission camera modal state
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraConfig, setCameraConfig] = useState<{
    title: string;
    instructions: string;
    facingMode: 'user' | 'environment';
    frameType: 'oval' | 'rectangle';
    target: 'cedula' | 'selfie';
  }>({
    title: 'Foto de tu Cédula de Identidad',
    instructions: 'Alinea la parte frontal de tu documento dentro del marco',
    facingMode: 'environment',
    frameType: 'rectangle',
    target: 'cedula',
  });

  const [newCedulaPhoto, setNewCedulaPhoto] = useState<string | null>(null);
  const [newSelfiePhoto, setNewSelfiePhoto] = useState<string | null>(null);
  const [reuploadSuccess, setReuploadSuccess] = useState(false);
  // Errores ligados al flujo (sin window.alert).
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isRejected = user.kycStatus === 'rejected';

  const handleRefreshStatus = async () => {
    setIsChecking(true);
    try {
      if (user.authUserId) {
        const dashboard = await authService.getDashboardData(user.authUserId);
        if (dashboard && dashboard.profile) {
          if (dashboard.profile.kycStatus === 'approved') {
            onKycApproved();
          } else if (dashboard.profile.kycStatus !== user.kycStatus) {
            onResubmitKyc?.();
          }
        }
      }
    } finally {
      setTimeout(() => setIsChecking(false), 800);
    }
  };

  const handleOpenCedulaCapture = () => {
    setCameraConfig({
      title: 'Nueva Foto de Cédula de Identidad',
      instructions: 'Asegúrate de que sea nítida, sin reflejos y legible',
      facingMode: 'environment',
      frameType: 'rectangle',
      target: 'cedula',
    });
    setIsCameraOpen(true);
  };

  const handleOpenSelfieCapture = () => {
    setCameraConfig({
      title: 'Nueva Selfie Facial en Vivo',
      instructions: 'Centra tu rostro dentro del marco con buena iluminación',
      facingMode: 'user',
      frameType: 'oval',
      target: 'selfie',
    });
    setIsCameraOpen(true);
  };

  const handlePhotoCaptured = (dataUrl: string) => {
    if (cameraConfig.target === 'cedula') {
      setNewCedulaPhoto(dataUrl);
    } else {
      setNewSelfiePhoto(dataUrl);
    }
    setErrorMessage(null);
  };

  const handleSendNewKyc = async () => {
    setErrorMessage(null);
    setReuploadSuccess(false);
    if (!newCedulaPhoto || !newSelfiePhoto) {
      setErrorMessage('Captura la cédula y la selfie antes de reenviar.');
      return;
    }

    setIsResubmitting(true);
    try {
      const fingerprint = getDeviceFingerprint();
      const ip = await getClientIpAddress();
      await authService.submitKyc(user.id, newCedulaPhoto, newSelfiePhoto, ip, fingerprint);
      setReuploadSuccess(true);
      onResubmitKyc?.();
    } catch (err: any) {
      setErrorMessage(err.message || 'No se pudieron reenviar los documentos. Intenta de nuevo.');
    } finally {
      setIsResubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-ubii-ground text-ubii-ink">
      <div className="mx-auto w-full max-w-[480px] md:max-w-xl px-4 py-5 md:py-10">
        <header className="flex items-center justify-between gap-3">
          <UbiiLogo />
          <button type="button" onClick={onLogout} className="ubii-btn-ghost">
            <LogOut className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            <span>Salir</span>
          </button>
        </header>

        {isRejected ? (
          /* Documentos observados: se corrigen y se reenvian */
          <section aria-labelledby="kyc-title" className="ubii-card mt-6 p-5 space-y-4">
            <div>
              <span className="ubii-badge-danger">
                <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                Documentos observados
              </span>
              <h1 id="kyc-title" className="text-h1 text-ubii-ink mt-3">
                Tus documentos requieren corrección
              </h1>
              <p className="text-body text-ubii-muted mt-1">
                {user.name}, la mesa de control observó tus recaudos. Sube fotos claras, con buena iluminación y
                sin reflejos.
              </p>
            </div>

            <ul className="divide-y divide-ubii-border border-y border-ubii-border">
              <li className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-body font-semibold text-ubii-ink">Foto de cédula de identidad</p>
                  <p className="text-meta text-ubii-muted">
                    {newCedulaPhoto ? 'Captura lista' : 'Anverso legible, sin reflejos'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenCedulaCapture}
                  className={newCedulaPhoto ? 'ubii-btn-secondary shrink-0' : 'ubii-btn-primary shrink-0'}
                >
                  {newCedulaPhoto ? (
                    <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Camera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{newCedulaPhoto ? 'Lista' : 'Capturar'}</span>
                </button>
              </li>
              <li className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-body font-semibold text-ubii-ink">Selfie en vivo</p>
                  <p className="text-meta text-ubii-muted">
                    {newSelfiePhoto ? 'Captura lista' : 'Rostro centrado con buena luz'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenSelfieCapture}
                  className={newSelfiePhoto ? 'ubii-btn-secondary shrink-0' : 'ubii-btn-primary shrink-0'}
                >
                  {newSelfiePhoto ? (
                    <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Camera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{newSelfiePhoto ? 'Lista' : 'Capturar'}</span>
                </button>
              </li>
            </ul>

            {errorMessage && (
              <p role="alert" className="ubii-notice-danger">
                {errorMessage}
              </p>
            )}
            {reuploadSuccess && (
              <p role="status" className="ubii-notice-ok">
                Documentos reenviados. Están en revisión prioritaria.
              </p>
            )}

            <button
              type="button"
              onClick={handleSendNewKyc}
              disabled={isResubmitting || !newCedulaPhoto || !newSelfiePhoto}
              className="ubii-btn-primary w-full"
            >
              <span>{isResubmitting ? 'Reenviando…' : 'Reenviar a la mesa de control'}</span>
              <ArrowRight className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </section>
        ) : (
          /* Sala de espera: revision manual */
          <section aria-labelledby="kyc-title" className="ubii-card mt-6 p-5 space-y-4">
            <div>
              <span className="ubii-badge-warn">
                <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                En revisión manual
              </span>
              <h1 id="kyc-title" className="text-h1 text-ubii-ink mt-3">
                Verificación de identidad
              </h1>
              <p className="text-body text-ubii-muted mt-1">
                {user.name}, la mesa de control recibió tus documentos y los está validando.
              </p>
            </div>

            <ul className="divide-y divide-ubii-border border-y border-ubii-border">
              {[
                'Teléfono validado por código de seguridad',
                'Fotografía de cédula de identidad recibida',
                'Selfie en vivo capturada',
              ].map((item) => (
                <li key={item} className="py-3 flex items-start gap-2.5 text-body text-ubii-ink">
                  <CheckCircle2 className="w-5 h-5 text-ubii-ok shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
              <li className="py-3 flex items-start gap-2.5 text-body font-semibold text-ubii-warn">
                <Clock className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Aprobación de un analista (unos 10 minutos)</span>
              </li>
            </ul>

            <p className="text-meta text-ubii-muted">
              Los fondos no se liberan hasta cotejar la cédula con tu selfie.
            </p>

            <button type="button" onClick={handleRefreshStatus} disabled={isChecking} className="ubii-btn-secondary w-full">
              <RefreshCw className={`w-4 h-4 ${isChecking ? 'animate-spin' : ''}`} strokeWidth={1.75} aria-hidden="true" />
              <span>{isChecking ? 'Consultando…' : 'Consultar estado actual'}</span>
            </button>
          </section>
        )}
      </div>

      {/* Camera Capture Modal for re-submission */}
      <CameraCaptureModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        title={cameraConfig.title}
        instructions={cameraConfig.instructions}
        facingMode={cameraConfig.facingMode}
        frameType={cameraConfig.frameType}
        onCapture={handlePhotoCaptured}
      />
    </div>
  );
}
