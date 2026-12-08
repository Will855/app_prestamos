import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Camera, RefreshCw, Check, X, AlertCircle, FlipHorizontal, Upload, Sparkles } from 'lucide-react';

interface CameraCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  instructions: string;
  facingMode?: 'user' | 'environment';
  frameType?: 'oval' | 'rectangle';
  onCapture: (imageDataUrl: string) => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  isOpen,
  onClose,
  title,
  instructions,
  facingMode = 'user',
  frameType = 'oval',
  onCapture,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [currentFacingMode, setCurrentFacingMode] = useState<'user' | 'environment'>(facingMode);
  const [isLoadingCamera, setIsLoadingCamera] = useState<boolean>(true);

  // Detener el stream de la cámara de forma segura
  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Iniciar stream de la cámara (sin dependencia cíclica de stream)
  const startCamera = useCallback(async (mode: 'user' | 'environment') => {
    setIsLoadingCamera(true);
    setCameraError(null);

    // Detener stream previo si existe
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        throw new Error('InsecureContextOrNoWebRTC');
      }

      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: mode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      };

      const mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = mediaStream;
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
    } catch (err: any) {
      console.warn('Camera access error:', err);
      if (err.message === 'InsecureContextOrNoWebRTC') {
        setCameraError('Acceso directo a la cámara no soportado en esta conexión (requiere HTTPS o navegador moderno). Puedes subir una foto desde tus archivos o galería.');
      } else if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraError('Permiso de cámara denegado. Puedes habilitarlo en los ajustes del navegador o subir una foto desde tu galería.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraError('No se encontró ninguna cámara conectada. Puedes subir una foto desde tu dispositivo.');
      } else {
        setCameraError('No se pudo inicializar la cámara. Por favor intenta subir una foto directamente.');
      }
    } finally {
      setIsLoadingCamera(false);
    }
  }, []);

  // Ciclo de vida abrir / cerrar modal
  useEffect(() => {
    if (isOpen && !capturedImage) {
      startCamera(currentFacingMode);
    }

    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [isOpen, capturedImage, currentFacingMode, startCamera]);

  // Cerrar cámara y modal
  const handleClose = () => {
    stopStream();
    setCapturedImage(null);
    setCameraError(null);
    onClose();
  };

  // Flip Camera (Front / Back)
  const toggleFacingMode = () => {
    const nextMode = currentFacingMode === 'user' ? 'environment' : 'user';
    setCurrentFacingMode(nextMode);
    startCamera(nextMode);
  };

  // Capture Snapshot from Video Frame
  const takeSnapshot = () => {
    if (!videoRef.current) return;

    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Flip horizontal if front camera
    if (currentFacingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);

    setCapturedImage(dataUrl);

    // Detener stream para ahorrar batería y recursos
    stopStream();
  };

  // Retake photo
  const handleRetake = () => {
    setCapturedImage(null);
    startCamera(currentFacingMode);
  };

  // Confirm photo
  const handleConfirm = () => {
    if (capturedImage) {
      onCapture(capturedImage);
      handleClose();
    }
  };

  // Fallback: File upload if camera denied or from gallery (with auto-compression to <300KB)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const rawResult = event.target?.result as string;
        if (!rawResult) return;

        // Downscale high-resolution mobile camera uploads using off-screen canvas
        const img = new Image();
        img.onload = () => {
          const maxDim = 1280;
          let width = img.width;
          let height = img.height;

          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL('image/jpeg', 0.82);
            setCapturedImage(compressed);
          } else {
            setCapturedImage(rawResult);
          }
          setCameraError(null);
        };
        img.onerror = () => {
          setCapturedImage(rawResult);
          setCameraError(null);
        };
        img.src = rawResult;
      };
      reader.readAsDataURL(file);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/90 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-sm rounded-3xl bg-[#121824] border border-white/10 text-white shadow-2xl relative overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-4 flex items-center justify-between border-b border-white/5">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-[#00F0FF]" />
              {title}
            </h3>
            <p className="text-[11px] text-gray-400">{instructions}</p>
          </div>
          <button
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-gray-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Viewfinder Area */}
        <div className="relative flex-1 bg-black min-h-[320px] max-h-[420px] flex items-center justify-center overflow-hidden">
          {cameraError ? (
            <div className="p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>
              <p className="text-xs text-gray-300 leading-relaxed">{cameraError}</p>
              
              {/* File upload fallback */}
              <div>
                <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF] text-black font-bold text-xs shadow-lg active:scale-95 transition">
                  <Upload className="w-4 h-4" />
                  <span>Subir Foto del Dispositivo</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture={currentFacingMode === 'user' ? 'user' : 'environment'}
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          ) : capturedImage ? (
            /* Snapshot Preview */
            <div className="relative w-full h-full flex items-center justify-center">
              <img
                src={capturedImage}
                alt="Captura KYC"
                className="w-full h-full object-cover rounded-xl"
              />
              <div className="absolute top-3 left-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-full text-[11px] text-emerald-400 font-semibold border border-emerald-500/30 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                <span>Foto capturada</span>
              </div>
            </div>
          ) : (
            /* Live Camera Feed */
            <div className="relative w-full h-full flex items-center justify-center">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${currentFacingMode === 'user' ? 'scale-x-[-1]' : ''}`}
              />

              {/* Guiding Overlays (Binance KYC Style) */}
              {frameType === 'oval' ? (
                /* Oval Guide for Face Selfie */
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                  <div className="w-48 h-64 border-2 border-dashed border-[#00F0FF] rounded-full shadow-[0_0_40px_rgba(0,240,255,0.25)] flex items-center justify-center">
                    <span className="text-[10px] uppercase font-bold text-[#00F0FF] bg-black/60 px-2 py-0.5 rounded-full">
                      Centra tu rostro
                    </span>
                  </div>
                </div>
              ) : (
                /* Rectangular Guide for Cédula ID */
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                  <div className="w-72 h-44 border-2 border-dashed border-[#00F0FF] rounded-2xl shadow-[0_0_40px_rgba(0,240,255,0.25)] flex items-center justify-center">
                    <span className="text-[10px] uppercase font-bold text-[#00F0FF] bg-black/60 px-2 py-0.5 rounded-full">
                      Alinea tu Cédula aquí
                    </span>
                  </div>
                </div>
              )}

              {/* Flip camera toggle button */}
              <button
                type="button"
                onClick={toggleFacingMode}
                className="absolute top-3 right-3 p-2 rounded-xl bg-black/60 backdrop-blur-md text-white hover:bg-black/80 transition"
                title="Cambiar de cámara"
              >
                <FlipHorizontal className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-[#0B0E14] border-t border-white/5">
          {capturedImage ? (
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={handleRetake}
                className="flex-1 py-3 rounded-2xl bg-slate-800 text-gray-300 font-bold text-xs hover:bg-slate-700 active:scale-95 transition flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Repetir</span>
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="flex-1 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 text-black font-extrabold text-xs shadow-lg shadow-emerald-500/20 active:scale-95 transition flex items-center justify-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Usar Esta Foto</span>
              </button>
            </div>
          ) : !cameraError ? (
            <div className="flex items-center justify-between">
              {/* Optional gallery fallback */}
              <label className="cursor-pointer text-gray-400 hover:text-white p-2 text-xs flex items-center gap-1">
                <Upload className="w-4 h-4" />
                <span className="text-[11px]">Galería</span>
                <input
                  type="file"
                  accept="image/*"
                  capture={currentFacingMode === 'user' ? 'user' : 'environment'}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              {/* Shutter Button */}
              <button
                type="button"
                onClick={takeSnapshot}
                disabled={isLoadingCamera}
                className="w-16 h-16 rounded-full border-4 border-white p-1 flex items-center justify-center active:scale-90 transition mx-auto disabled:opacity-50"
              >
                <div className="w-full h-full rounded-full bg-gradient-to-tr from-[#7B2CBF] to-[#00F0FF] shadow-lg shadow-[#00F0FF]/30" />
              </button>

              <div className="w-12" /> {/* Spacer */}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
