/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ubii: {
          bg: '#0B0E14',
          card: '#121824',
          cardElevated: '#1A2234',
          border: 'rgba(255, 255, 255, 0.08)',
          purple: '#6C5CE7',
          purpleLight: '#8C7AE6',
          purpleDark: '#4A3DA8',
          cyan: '#00F2FE',
          cyanDark: '#0984E3',
          gold: '#F59E0B',
          goldLight: '#FCD34D',
          emerald: '#10B981',
          crimson: '#EF4444'
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        'ubii-card': '0 8px 30px rgba(0, 0, 0, 0.45)',
        'ubii-purple': '0 0 25px rgba(108, 92, 231, 0.35)',
        'ubii-cyan': '0 0 20px rgba(0, 242, 254, 0.35)',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(100%)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        scaleUp: {
          '0%': { transform: 'scale(0.92)', opacity: '0' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-4px)' },
          '40%, 80%': { transform: 'translateX(4px)' },
        },
      },
      animation: {
        'fade-in': 'fadeIn 0.25s ease-out forwards',
        'slide-up': 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'scale-up': 'scaleUp 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'shake': 'shake 0.4s ease-in-out',
      },
    },
  },
  plugins: [],
}
