import React, { useState, useEffect } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { authService, RegisterPayload } from '../services/authService';
import { getDeviceFingerprint, getClientIpAddress } from '../utils/fingerprint';
import { CameraCaptureModal } from './CameraCaptureModal';
import { UbiiLogo } from './ui/Logo';
import { fireConfetti } from '../utils/celebration';
import {
  AuthLoginForm,
  AuthStepIdentity,
  AuthStepOtp,
  AuthStepBiometrics,
  AuthStepPersonalProfile,
  AuthStepCelebration,
} from './auth';

interface AuthScreenProps {
  onSuccess: (userData: any) => void;
  onExploreDemo: () => void;
}

const STEP_TITLES: Record<number, string> = {
  1: 'Identificación',
  2: 'Código de seguridad',
  3: 'Verificación de identidad',
  4: 'Perfil y contraseña',
};

const REQUIREMENTS = [
  'Cédula de identidad vigente',
  'Teléfono móvil venezolano (0412, 0414, 0424, 0416 o 0426)',
  'Foto de la cédula y selfie en vivo para la verificación de identidad',
];

const Requirements: React.FC<{ tone?: 'light' | 'ink' }> = ({ tone = 'ink' }) => {
  const muted = tone === 'light' ? 'text-ubii-ground/80' : 'text-ubii-muted';
  const strong = tone === 'light' ? 'text-ubii-ground' : 'text-ubii-ink';
  return (
    <div>
      <h2 className={`text-h2 ${strong}`}>Qué necesitas para abrir tu cuenta</h2>
      <ul className="mt-3 space-y-2">
        {REQUIREMENTS.map((item) => (
          <li key={item} className="flex items-start gap-2.5 text-body">
            <Check className={`w-4 h-4 shrink-0 mt-1 ${tone === 'light' ? 'text-ubii-ground' : 'text-ubii-accent'}`} strokeWidth={2} aria-hidden="true" />
            <span className={muted}>{item}</span>
          </li>
        ))}
      </ul>
      <p className={`mt-3 text-meta ${muted}`}>Acreditación el mismo día tras validación.</p>
    </div>
  );
};

export function AuthScreen({ onSuccess }: AuthScreenProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Registration step 1 state
  const [cedulaType, setCedulaType] = useState<'V' | 'E'>('V');
  const [cedulaNumber, setCedulaNumber] = useState('');
  const [phonePrefix, setPhonePrefix] = useState('0412');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');

  // 2FA OTP step 2 state
  const [otpCode, setOtpCode] = useState('');
  const [otpSentCode, setOtpSentCode] = useState<string | null>(null);
  const [otpCountdown, setOtpCountdown] = useState<number>(180);

  // Biometrics step 3 state
  const [cedulaPhoto, setCedulaPhoto] = useState<string | null>(null);
  const [selfiePhoto, setSelfiePhoto] = useState<string | null>(null);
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

  // Personal profile step 4 state
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [birthDate, setBirthDate] = useState('1998-05-15');
  const [occupation, setOccupation] = useState('Comerciante');
  const [monthlyIncome, setMonthlyIncome] = useState(300);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(true);

  // Login form state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Registration result cache for celebration step
  const [registeredUser, setRegisteredUser] = useState<any>(null);

  // Countdown timer for OTP
  useEffect(() => {
    let timer: any;
    if (step === 2 && otpCountdown > 0) {
      timer = setInterval(() => {
        setOtpCountdown((prev) => prev - 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [step, otpCountdown]);

  // Camera openers
  const handleOpenCedulaCamera = () => {
    setCameraConfig({
      title: 'Foto de tu Cédula de Identidad',
      instructions: 'Alinea la parte frontal de tu cédula dentro del marco',
      facingMode: 'environment',
      frameType: 'rectangle',
      target: 'cedula',
    });
    setIsCameraOpen(true);
  };

  const handleOpenSelfieCamera = () => {
    setCameraConfig({
      title: 'Selfie de Verificación en Vivo',
      instructions: 'Centra tu rostro dentro del óvalo con buena iluminación',
      facingMode: 'user',
      frameType: 'oval',
      target: 'selfie',
    });
    setIsCameraOpen(true);
  };

  const handlePhotoCaptured = (imageDataUrl: string) => {
    if (cameraConfig.target === 'cedula') {
      setCedulaPhoto(imageDataUrl);
    } else {
      setSelfiePhoto(imageDataUrl);
    }
  };

  // Step 1: Send OTP verification code
  const handleNextToStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanCedula = cedulaNumber.replace(/\D/g, '');
    if (cleanCedula.length < 6 || cleanCedula.length > 9) {
      setErrorMessage('Ingresa una cédula válida (6 a 9 dígitos numéricos).');
      return;
    }

    const cleanPhone = phoneNumber.replace(/\D/g, '');
    if (cleanPhone.length !== 7) {
      setErrorMessage('Ingresa los 7 dígitos restantes de tu teléfono.');
      return;
    }

    const fullPhone = `${phonePrefix}${cleanPhone}`;
    const vzlaPhoneRegex = /^(0412|0414|0424|0416|0426)\d{7}$/;
    if (!vzlaPhoneRegex.test(fullPhone)) {
      setErrorMessage('Operadora venezolana inválida. El prefijo debe ser 0412, 0414, 0424, 0416 o 0426.');
      return;
    }

    if (!email.includes('@') || !email.includes('.')) {
      setErrorMessage('Ingresa un correo electrónico válido.');
      return;
    }

    setIsLoading(true);

    try {
      const res = await authService.sendOtp(fullPhone);
      setOtpSentCode(res.code || null);
      setOtpCountdown(res.expiresInSeconds || 180);
      setOtpCode('');
      setStep(2);
    } catch (err: any) {
      console.error('OTP send error:', err);
      setErrorMessage(err.message || 'Error al enviar código de verificación.');
    } finally {
      setIsLoading(false);
    }
  };

  // Step 2: Verify OTP
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (otpCode.trim().length !== 6) {
      setErrorMessage('Ingresa el código completo de 6 dígitos.');
      return;
    }

    setIsLoading(true);

    try {
      const fullPhone = `${phonePrefix}${phoneNumber.replace(/\D/g, '')}`;
      await authService.verifyOtp(fullPhone, otpCode.trim());
      setStep(3);
    } catch (err: any) {
      console.error('OTP verify error:', err);
      setErrorMessage(err.message || 'Código de seguridad incorrecto o expirado.');
    } finally {
      setIsLoading(false);
    }
  };

  // Resend OTP
  const handleResendOtp = async () => {
    setErrorMessage(null);
    setIsLoading(true);
    try {
      const fullPhone = `${phonePrefix}${phoneNumber.replace(/\D/g, '')}`;
      const res = await authService.sendOtp(fullPhone);
      setOtpSentCode(res.code || null);
      setOtpCountdown(180);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error al reenviar código.');
    } finally {
      setIsLoading(false);
    }
  };

  // Step 3: Biometrics validation
  const handleNextToStep4 = () => {
    setErrorMessage(null);
    if (!cedulaPhoto) {
      setErrorMessage('Por favor toma una foto de tu cédula usando la cámara antes de continuar.');
      return;
    }
    if (!selfiePhoto) {
      setErrorMessage('Por favor toma una selfie en vivo con la cámara para validar tu identidad.');
      return;
    }
    setStep(4);
  };

  // Step 4: Submission -> Registration in Supabase + KYC photos
  const handleCompleteRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!firstName.trim() || !lastName.trim()) {
      setErrorMessage('Por favor ingresa tus nombres y apellidos completos.');
      return;
    }

    if (password.length < 8) {
      setErrorMessage('La contraseña debe tener al menos 8 caracteres.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Las contraseñas no coinciden.');
      return;
    }

    if (!termsAccepted) {
      setErrorMessage('Debes aceptar los términos y condiciones de Ubii Crédito.');
      return;
    }

    if (!cedulaPhoto || !selfiePhoto) {
      setErrorMessage('Se requiere la foto de la cédula y selfie biométrica.');
      setStep(3);
      return;
    }

    setIsLoading(true);

    try {
      const fullPhone = `${phonePrefix}${phoneNumber.replace(/\D/g, '')}`;
      const deviceFingerprint = getDeviceFingerprint();
      const ipAddress = await getClientIpAddress();

      const payload: RegisterPayload = {
        cedulaType,
        cedulaNumber: cedulaNumber.replace(/\D/g, ''),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: fullPhone,
        email: email.trim().toLowerCase(),
        password,
        occupation,
        monthlyIncome,
        birthDate: birthDate || undefined,
        deviceFingerprint,
        ipAddress,
        termsAccepted,
      };

      const result = await authService.register(payload);
      setRegisteredUser(result);

      // Submit KYC photos with IP & device fingerprint for non-repudiation
      if (result && result.profile && result.profile.id) {
        await authService.submitKyc(
          result.profile.id,
          cedulaPhoto,
          selfiePhoto,
          ipAddress,
          deviceFingerprint
        );
      }

      // Celebracion: no se lanza si la persona pidio menos movimiento.
      fireConfetti({ particleCount: 70, spread: 60 });

      setStep(5);
    } catch (err: any) {
      console.error('Registration error:', err);
      setErrorMessage(err.message || 'Error al procesar el registro. Intenta de nuevo.');
    } finally {
      setIsLoading(false);
    }
  };

  // Login handler
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!loginIdentifier.trim() || !loginPassword) {
      setErrorMessage('Ingresa tu cédula o correo y tu contraseña.');
      return;
    }

    setIsLoading(true);

    try {
      const sessionData = await authService.login(loginIdentifier, loginPassword);
      if (sessionData && sessionData.user) {
        const dashboard = await authService.getDashboardData(sessionData.user.id);
        if (dashboard) {
          onSuccess(dashboard);
        } else {
          setErrorMessage('Sesión iniciada, pero no se encontró un perfil de crédito activo.');
        }
      }
    } catch (err: any) {
      console.error('Login error:', err);
      setErrorMessage(err.message || 'Error al iniciar sesión.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleFinishOnboarding = async () => {
    if (registeredUser && registeredUser.profile && registeredUser.profile.auth_user_id) {
      const dashboard = await authService.getDashboardData(registeredUser.profile.auth_user_id);
      if (dashboard) {
        dashboard.profile.kycStatus = 'pending_review';
        onSuccess(dashboard);
        return;
      }
    }
    const sessionUser = await authService.getCurrentSession();
    if (sessionUser) {
      const dashboard = await authService.getDashboardData(sessionUser.id);
      if (dashboard) {
        onSuccess(dashboard);
        return;
      }
    }
    setErrorMessage('No se pudo cargar tu cuenta recién creada. Inicia sesión con tu correo y contraseña.');
  };

  const formatCountdown = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  return (
    <div className="min-h-screen bg-ubii-ground text-ubii-ink">
      <div className="mx-auto max-w-[480px] min-[900px]:max-w-none min-[900px]:grid min-[900px]:grid-cols-12 min-[900px]:min-h-screen">
        {/* Panel de identidad: en escritorio es la columna izquierda; en movil, la cabecera. */}
        <aside className="px-4 pt-5 pb-4 min-w-0 min-[900px]:col-span-5 min-[900px]:px-10 min-[900px]:py-12 min-[900px]:bg-ubii-ledger min-[900px]:text-ubii-ground min-[900px]:border-r min-[900px]:border-ubii-ledger-border min-[900px]:flex min-[900px]:flex-col">
          <div>
            <UbiiLogo className="min-[900px]:hidden" />
            <UbiiLogo tone="light" className="hidden min-[900px]:inline-flex" />

            <h1 className="mt-3 text-h1 text-ubii-ink min-[900px]:mt-10 min-[900px]:text-[1.75rem] min-[900px]:text-ubii-ground">
              Microcrédito bimonetario en USD y Bs.
            </h1>
            <p className="mt-2 text-body text-ubii-muted min-[900px]:text-ubii-ground/80">
              Solicita tu línea de crédito y recíbela en tu cuenta bancaria o Pago Móvil, a la tasa oficial del BCV.
            </p>
          </div>

          <div className="hidden min-[900px]:block mt-10">
            <Requirements tone="light" />
          </div>

          <p className="hidden min-[900px]:block mt-auto pt-10 text-meta text-ubii-ground/70">
            Operaciones de crédito regidas por la normativa prudencial de la Superintendencia de las Instituciones
            del Sector Bancario (SUDEBAN). Tasa de cambio: publicación oficial del Banco Central de Venezuela.
          </p>
        </aside>

        {/* Columna del formulario */}
        <div className="px-4 pb-8 min-w-0 min-[900px]:col-span-7 min-[900px]:px-10 min-[900px]:py-12 min-[900px]:flex min-[900px]:flex-col min-[900px]:justify-center">
          <div className="w-full min-[900px]:max-w-md min-[900px]:mx-auto">
            {/* Pestanas: borde inferior de 2 px en la activa */}
            {step !== 5 && (
              <div role="tablist" aria-label="Tipo de acceso" className="flex border-b border-ubii-border mb-5">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setErrorMessage(null);
                  }}
                  className={`flex-1 min-h-[44px] px-3 -mb-px border-b-2 text-body transition-colors duration-150 ease-ubii ${
                    mode === 'register'
                      ? 'border-ubii-accent text-ubii-accent font-semibold'
                      : 'border-transparent text-ubii-muted hover:text-ubii-ink'
                  }`}
                >
                  Crear cuenta
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setErrorMessage(null);
                  }}
                  className={`flex-1 min-h-[44px] px-3 -mb-px border-b-2 text-body transition-colors duration-150 ease-ubii ${
                    mode === 'login'
                      ? 'border-ubii-accent text-ubii-accent font-semibold'
                      : 'border-transparent text-ubii-muted hover:text-ubii-ink'
                  }`}
                >
                  Iniciar sesión
                </button>
              </div>
            )}

            {errorMessage && (
              <div role="alert" className="ubii-notice-danger mb-4">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                <p className="text-body">{errorMessage}</p>
              </div>
            )}

            {mode === 'login' && step !== 5 && (
              <AuthLoginForm
                loginIdentifier={loginIdentifier}
                onChangeIdentifier={setLoginIdentifier}
                loginPassword={loginPassword}
                onChangePassword={setLoginPassword}
                showLoginPassword={showLoginPassword}
                onToggleShowPassword={() => setShowLoginPassword((prev) => !prev)}
                isLoading={isLoading}
                onSubmit={handleLoginSubmit}
              />
            )}

            {mode === 'register' && (
              <div className="ubii-card p-5">
                {step < 5 && (
                  <div className="mb-5">
                    <p className="text-meta text-ubii-muted">
                      Paso <span className="ubii-num font-semibold text-ubii-ink">{step}</span> de 4 ·{' '}
                      <span className="font-semibold text-ubii-ink">{STEP_TITLES[step]}</span>
                    </p>
                    <div
                      role="progressbar"
                      aria-label="Paso del registro"
                      aria-valuenow={step}
                      aria-valuemin={1}
                      aria-valuemax={4}
                      className="mt-2 grid grid-cols-4 gap-1.5"
                    >
                      {[1, 2, 3, 4].map((index) => (
                        <span
                          key={index}
                          className={`h-1.5 rounded-full ${index <= step ? 'bg-ubii-accent' : 'bg-ubii-inset'}`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {step === 1 && (
                  <AuthStepIdentity
                    cedulaType={cedulaType}
                    onChangeCedulaType={setCedulaType}
                    cedulaNumber={cedulaNumber}
                    onChangeCedulaNumber={setCedulaNumber}
                    phonePrefix={phonePrefix}
                    onChangePhonePrefix={setPhonePrefix}
                    phoneNumber={phoneNumber}
                    onChangePhoneNumber={setPhoneNumber}
                    email={email}
                    onChangeEmail={setEmail}
                    isLoading={isLoading}
                    onSubmit={handleNextToStep2}
                  />
                )}

                {step === 2 && (
                  <AuthStepOtp
                    phonePrefix={phonePrefix}
                    phoneNumber={phoneNumber}
                    otpCode={otpCode}
                    onChangeOtpCode={setOtpCode}
                    otpSentCode={otpSentCode}
                    otpCountdown={otpCountdown}
                    formatCountdown={formatCountdown}
                    onResendOtp={handleResendOtp}
                    onBack={() => setStep(1)}
                    onSubmit={handleVerifyOtp}
                    isLoading={isLoading}
                  />
                )}

                {step === 3 && (
                  <AuthStepBiometrics
                    cedulaPhoto={cedulaPhoto}
                    selfiePhoto={selfiePhoto}
                    onOpenCedulaCamera={handleOpenCedulaCamera}
                    onOpenSelfieCamera={handleOpenSelfieCamera}
                    onBack={() => setStep(2)}
                    onNext={handleNextToStep4}
                  />
                )}

                {step === 4 && (
                  <AuthStepPersonalProfile
                    firstName={firstName}
                    onChangeFirstName={setFirstName}
                    lastName={lastName}
                    onChangeLastName={setLastName}
                    birthDate={birthDate}
                    onChangeBirthDate={setBirthDate}
                    occupation={occupation}
                    onChangeOccupation={setOccupation}
                    monthlyIncome={monthlyIncome}
                    onChangeMonthlyIncome={setMonthlyIncome}
                    password={password}
                    onChangePassword={setPassword}
                    confirmPassword={confirmPassword}
                    onChangeConfirmPassword={setConfirmPassword}
                    showPassword={showPassword}
                    onToggleShowPassword={() => setShowPassword((prev) => !prev)}
                    termsAccepted={termsAccepted}
                    onChangeTermsAccepted={setTermsAccepted}
                    isLoading={isLoading}
                    onBack={() => setStep(3)}
                    onSubmit={handleCompleteRegistration}
                  />
                )}

                {step === 5 && (
                  <AuthStepCelebration firstName={firstName} onFinish={handleFinishOnboarding} />
                )}
              </div>
            )}

            {/* Movil: requisitos y nota regulatoria debajo del formulario, sin huecos muertos. */}
            <div className="mt-6 space-y-4 min-[900px]:hidden">
              <Requirements />
              <p className="text-meta text-ubii-muted">
                Operaciones de crédito regidas por la normativa prudencial de SUDEBAN. Tasa de cambio: publicación
                oficial del Banco Central de Venezuela.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Camera Capture Modal */}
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

export default AuthScreen;
