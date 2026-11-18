import React, { useState } from 'react';
import { 
  Clock, 
  ShieldCheck, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  LogOut, 
  Camera, 
  ArrowRight
} from 'lucide-react';
import { authService } from '../services/authService';
import { CameraCaptureModal } from './CameraCaptureModal';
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
  };

  const handleSendNewKyc = async () => {
    if (!newCedulaPhoto || !newSelfiePhoto) {
      alert('Debes capturar tanto la cédula como la selfie antes de reenviar.');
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
      alert(err.message || 'Error al reenviar documentos KYC.');
    } finally {
      setIsResubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-white flex flex-col justify-between px-4 py-6 max-w-md mx-auto relative overflow-hidden animate-fade-in">
      {/* Background glow */}
      <div className={`absolute top-10 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full blur-3xl pointer-events-none ${isRejected ? 'bg-rose-500/10' : 'bg-amber-500/10'}`} />

      {/* Top Bar */}
      <div className="flex items-center justify-between relative z-10">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#7B2CBF] to-[#00F0FF] flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-white" />
          </div>
          <span className="text-base font-bold text-white tracking-tight">ubii crédito</span>
        </div>

        <button
          onClick={onLogout}
          className="text-xs text-gray-400 hover:text-rose-400 flex items-center gap-1 transition p-2"
          title="Cerrar sesión"
        >
          <LogOut className="w-4 h-4" />
          <span>Salir</span>
        </button>
      </div>

      {/* Central Card */}
      <div className="relative z-10 py-4">
        {isRejected ? (
          /* Rejected KYC Screen */
          <div className="p-6 rounded-3xl bg-[#131824] border border-rose-500/30 shadow-2xl text-center space-y-4">
            <div className="relative inline-block">
              <div className="w-20 h-20 rounded-3xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto text-rose-400">
                <AlertTriangle className="w-10 h-10" />
              </div>
              <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-rose-500 text-white font-extrabold text-xs flex items-center justify-center">
                ✕
              </span>
            </div>

            <div>
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-500/20 text-rose-300 border border-rose-500/30">
                Verificación Observada
              </span>
              <h2 className="text-xl font-black text-white mt-2">
                Documentos Requieren Corrección
              </h2>
              <p className="text-xs text-gray-300 mt-1 max-w-xs mx-auto leading-relaxed">
                Estimado/a <b className="text-white">{user.name}</b>, la mesa de control observó tus recaudos. Por favor sube fotos claras con buena iluminación.
              </p>
            </div>

            {/* Re-upload checklist */}
            <div className="p-4 rounded-2xl bg-[#1A2234] border border-white/5 text-left space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-gray-200">1. Foto de Cédula de Identidad:</span>
                <button
                  type="button"
                  onClick={handleOpenCedulaCapture}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 ${
                    newCedulaPhoto ? 'bg-emerald-500/20 text-emerald-400' : 'bg-ubii-cyan text-black hover:opacity-90'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{newCedulaPhoto ? '✓ Lista' : 'Capturar'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-gray-200">2. Selfie Biométrica en Vivo:</span>
                <button
                  type="button"
                  onClick={handleOpenSelfieCapture}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 ${
                    newSelfiePhoto ? 'bg-emerald-500/20 text-emerald-400' : 'bg-ubii-cyan text-black hover:opacity-90'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{newSelfiePhoto ? '✓ Lista' : 'Capturar'}</span>
                </button>
              </div>
            </div>

            {reuploadSuccess && (
              <p className="text-xs text-emerald-400 font-bold">
                ¡Nuevos documentos enviados! Están en revisión prioritaria.
              </p>
            )}

            <button
              onClick={handleSendNewKyc}
              disabled={isResubmitting || !newCedulaPhoto || !newSelfiePhoto}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-xs shadow-lg shadow-cyan-500/20 active:scale-95 transition flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {isResubmitting ? (
                <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Reenviar a Mesa de Control</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        ) : (
          /* Pending Review Waiting Room */
          <div className="p-6 rounded-3xl bg-[#131824] border border-amber-500/30 shadow-2xl text-center space-y-4">
            <div className="relative inline-block">
              <div className="w-20 h-20 rounded-3xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto text-amber-400">
                <Clock className="w-10 h-10 animate-pulse" />
              </div>
              <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-amber-500 text-black font-extrabold text-xs flex items-center justify-center">
                ⏳
              </span>
            </div>

            <div>
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                En Revisión Manual (KYC)
              </span>
              <h2 className="text-xl font-black text-white mt-2">
                Verificación de Identidad
              </h2>
              <p className="text-xs text-gray-300 mt-1 max-w-xs mx-auto leading-relaxed">
                Hola, <b className="text-white">{user.name}</b>. Tus documentos fueron recibidos y están siendo validados por la mesa de control de riesgo.
              </p>
            </div>

            {/* Verification Checklist */}
            <div className="p-4 rounded-2xl bg-[#1A2234] border border-white/5 text-left space-y-3 text-xs">
              <div className="flex items-center gap-3 text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="text-gray-200">Canal telefónico validado por código OTP</span>
              </div>
              <div className="flex items-center gap-3 text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="text-gray-200">Fotografía de Cédula de Identidad recibida</span>
              </div>
              <div className="flex items-center gap-3 text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="text-gray-200">Selfie biométrica con cámara capturada</span>
              </div>
              <div className="flex items-center gap-3 text-amber-400 font-semibold pt-1 border-t border-white/5">
                <Clock className="w-4 h-4 shrink-0 animate-spin" />
                <span>Aprobación de analista humano (Tiempo: ~10 min)</span>
              </div>
            </div>

            {/* Time notice */}
            <p className="text-[11px] text-gray-400">
              Siguiendo las mejores prácticas de seguridad financiera (estilo Binance), los fondos no se liberan hasta cotejar la cédula con tu selfie.
            </p>

            <button
              onClick={handleRefreshStatus}
              disabled={isChecking}
              className="w-full py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-gray-300 text-xs font-bold transition flex items-center justify-center gap-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              <span>Consultar Estado Actual</span>
            </button>
          </div>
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
