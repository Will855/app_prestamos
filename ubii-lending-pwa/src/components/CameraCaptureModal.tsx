import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Camera, RefreshCw, Check, AlertCircle, FlipHorizontal, Upload } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { useDialog } from '../hooks/useDialog';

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

  useDialog(isOpen, handleClose);

  if (!isOpen) return null;

  const guideLabel = frameType === 'oval' ? 'Centra tu rostro' : 'Alinea tu cédula aquí';

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      subtitle={instructions}
      icon={<Camera className="w-5 h-5" strokeWidth={1.75} />}
      size="sm"
      bodyClassName="flex flex-col"
    >
      {/* Visor */}
      <div className="relative bg-black min-h-[320px] max-h-[420px] flex items-center justify-center overflow-hidden">
        {cameraError ? (
          <div className="p-6 text-center space-y-4">
            <span className="w-12 h-12 rounded-sm bg-ubii-warn-bg text-ubii-warn flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <p className="text-body text-white">{cameraError}</p>

            <label className="ubii-btn-primary cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ubii-accent">
              <Upload className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Subir foto del dispositivo</span>
              <input
                type="file"
                accept="image/*"
                capture={currentFacingMode === 'user' ? 'user' : 'environment'}
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>
        ) : capturedImage ? (
          <div className="relative w-full h-full flex items-center justify-center">
            <img src={capturedImage} alt="Captura de verificación de identidad" className="w-full h-full object-cover" />
            <span className="absolute top-3 left-3 bg-ubii-surface px-2.5 py-1 rounded-sm text-meta text-ubii-ok font-semibold flex items-center gap-1.5">
              <Check className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              Foto capturada
            </span>
          </div>
        ) : (
          <div className="relative w-full h-full flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${currentFacingMode === 'user' ? 'scale-x-[-1]' : ''}`}
            />

            {/* Guias de encuadre */}
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div
                className={`border-2 border-dashed border-white flex items-center justify-center ${
                  frameType === 'oval' ? 'w-48 h-64 rounded-full' : 'w-72 h-44 rounded-md'
                }`}
              >
                <span className="bg-black/70 px-2.5 py-1 rounded-sm text-meta font-semibold text-white">
                  {guideLabel}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={toggleFacingMode}
              className="absolute top-3 right-3 w-11 h-11 inline-flex items-center justify-center rounded-md bg-black/70 text-white hover:bg-black transition-colors duration-150 ease-ubii"
              aria-label="Cambiar de cámara"
            >
              <FlipHorizontal className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Acciones */}
      <div className="p-4 bg-ubii-surface">
        {capturedImage ? (
          <div className="flex gap-2">
            <button type="button" onClick={handleRetake} className="ubii-btn-secondary flex-1">
              <RefreshCw className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Repetir</span>
            </button>
            <button type="button" onClick={handleConfirm} className="ubii-btn-primary flex-1">
              <Check className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              <span>Usar esta foto</span>
            </button>
          </div>
        ) : !cameraError ? (
          <div className="flex items-center justify-between">
            <label className="ubii-btn-ghost cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ubii-accent">
              <Upload className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Galería</span>
              <input
                type="file"
                accept="image/*"
                capture={currentFacingMode === 'user' ? 'user' : 'environment'}
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={takeSnapshot}
              disabled={isLoadingCamera}
              className="w-16 h-16 rounded-full border-4 border-ubii-ink p-1 flex items-center justify-center transition-transform duration-150 ease-ubii active:scale-95 disabled:opacity-50"
              aria-label="Tomar foto"
            >
              <span className="w-full h-full rounded-full bg-ubii-accent" />
            </button>

            <span className="w-20" aria-hidden="true" />
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
};
