import React, { useState, useEffect } from 'react';
import { ShieldCheck, Zap, AlertCircle } from 'lucide-react';
import confetti from 'canvas-confetti';
import { authService, RegisterPayload } from '../services/authService';
import { getDeviceFingerprint, getClientIpAddress } from '../utils/fingerprint';
import { CameraCaptureModal } from './CameraCaptureModal';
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

export function AuthScreen({ onSuccess, onExploreDemo }: AuthScreenProps) {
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

      // Trigger Confetti Celebration!
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
        colors: ['#7B2CBF', '#9D4EDD', '#00F0FF', '#FFB703', '#10B981'],
      });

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
    <div className="min-h-screen bg-[#0B0E14] text-white flex flex-col justify-between px-4 py-6 max-w-md mx-auto relative overflow-hidden">
      {/* Background Neon ambient glows */}
      <div className="absolute -top-32 -left-32 w-80 h-80 bg-[#7B2CBF]/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute top-1/3 -right-32 w-80 h-80 bg-[#00F0FF]/15 rounded-full blur-3xl pointer-events-none" />

      {/* Top Bar / Brand */}
      <div className="relative z-10">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#7B2CBF] to-[#00F0FF] flex items-center justify-center shadow-lg shadow-[#7B2CBF]/30">
              <Zap className="w-5 h-5 text-white fill-white" />
            </div>
            <div>
              <span className="text-xl font-black tracking-tight text-white">ubii</span>
              <span className="text-xs ml-1.5 px-2 py-0.5 rounded-full bg-[#7B2CBF]/30 text-[#00F0FF] border border-[#7B2CBF]/40 font-bold tracking-wider">
                CRÉDITO
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Seguridad Bancaria</span>
          </div>
        </div>

        {/* Auth Toggle (Only in steps 1-4 or login) */}
        {step !== 5 && (
          <div className="grid grid-cols-2 p-1 bg-[#131823] rounded-2xl border border-white/10 mb-6">
            <button
              onClick={() => {
                setMode('register');
                setErrorMessage(null);
              }}
              className={`py-2.5 text-sm font-bold rounded-xl transition-all ${
                mode === 'register'
                  ? 'bg-gradient-to-r from-[#7B2CBF] to-[#9D4EDD] text-white shadow-md shadow-[#7B2CBF]/30'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Crear Cuenta
            </button>
            <button
              onClick={() => {
                setMode('login');
                setErrorMessage(null);
              }}
              className={`py-2.5 text-sm font-bold rounded-xl transition-all ${
                mode === 'login'
                  ? 'bg-gradient-to-r from-[#7B2CBF] to-[#9D4EDD] text-white shadow-md shadow-[#7B2CBF]/30'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Iniciar Sesión
            </button>
          </div>
        )}
      </div>

      {/* Main Container */}
      <div className="relative z-10 flex-1 flex flex-col justify-center">
        {/* Error notification alert */}
        {errorMessage && (
          <div className="mb-4 p-3.5 bg-rose-500/15 border border-rose-500/30 rounded-2xl flex items-center gap-3 text-rose-300 text-xs animate-shake">
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-400" />
            <p className="flex-1 font-medium">{errorMessage}</p>
          </div>
        )}

        {/* Login Form */}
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

        {/* Registration Wizard */}
        {mode === 'register' && (
          <div className="bg-[#131823]/90 border border-white/10 rounded-3xl p-6 backdrop-blur-xl shadow-2xl">
            {step < 5 && (
              <div className="mb-6">
                <div className="flex items-center justify-between text-xs font-bold text-gray-400 mb-2">
                  <span>Paso {step} de 4</span>
                  <span className="text-[#00F0FF]">
                    {step === 1 && '1. Identificación'}
                    {step === 2 && '2. Validación OTP'}
                    {step === 3 && '3. KYC Biométrico'}
                    {step === 4 && '4. Perfil y Seguridad'}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  <div
                    className={`h-1.5 rounded-full transition-all ${
                      step >= 1 ? 'bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF]' : 'bg-gray-800'
                    }`}
                  />
                  <div
                    className={`h-1.5 rounded-full transition-all ${
                      step >= 2 ? 'bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF]' : 'bg-gray-800'
                    }`}
                  />
                  <div
                    className={`h-1.5 rounded-full transition-all ${
                      step >= 3 ? 'bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF]' : 'bg-gray-800'
                    }`}
                  />
                  <div
                    className={`h-1.5 rounded-full transition-all ${
                      step >= 4 ? 'bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF]' : 'bg-gray-800'
                    }`}
                  />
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
              <AuthStepCelebration
                firstName={firstName}
                onFinish={handleFinishOnboarding}
              />
            )}
          </div>
        )}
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
