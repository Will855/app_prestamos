/**
 * Ubii Lending - Device Fingerprint & Non-Repudiation Security Utility
 * Captures hardware, canvas entropy, and environment parameters for fraud prevention.
 */

// Simple FNV-1a 64-bit hash function to generate a compact fingerprint hash
function fnv1a64(str: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h1 ^= str.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return ('00000000' + (h1 >>> 0).toString(16)).slice(-8);
}

/**
 * Generates an environment & hardware fingerprint string
 */
export function getDeviceFingerprint(): string {
  try {
    const screenInfo = `${screen.width}x${screen.height}x${screen.colorDepth}`;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
    const lang = navigator.language || 'es-VE';
    const platform = (navigator as any).userAgentData?.platform || navigator.platform || 'web';
    const cores = navigator.hardwareConcurrency || 4;
    const userAgent = navigator.userAgent || 'unknown';

    // Canvas fingerprint entropy
    let canvasHash = 'no-canvas';
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 40;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.textBaseline = 'top';
        ctx.font = "14px 'Arial'";
        ctx.fillStyle = '#7B2CBF';
        ctx.fillRect(10, 10, 60, 20);
        ctx.fillStyle = '#00F0FF';
        ctx.fillText('Ubii#Security#KYC', 15, 15);
        canvasHash = fnv1a64(canvas.toDataURL());
      }
    } catch {
      // Ignore canvas errors in restricted iframes
    }

    const rawSignature = `${userAgent}|${screenInfo}|${timeZone}|${lang}|${platform}|${cores}|${canvasHash}`;
    const hash = fnv1a64(rawSignature);
    const secondaryHash = fnv1a64(rawSignature.split('').reverse().join(''));

    return `UBII-DEV-${hash}${secondaryHash}`.toUpperCase();
  } catch (e) {
    return `UBII-DEV-FALLBACK-${Date.now().toString(16).toUpperCase()}`;
  }
}

/**
 * Fetches public IP or falls back to local host address
 */
export async function getClientIpAddress(): Promise<string> {
  try {
    // Quick timeout fetch to public IP lookup service
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1500);

    const res = await fetch('https://api.ipify.org?format=json', {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const json = await res.json();
      if (json && json.ip) {
        return json.ip;
      }
    }
  } catch {
    // Ignore network timeouts when offline or in isolated network
  }

  return '127.0.0.1';
}
