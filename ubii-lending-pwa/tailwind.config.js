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
          ground: '#F6F5F0',
          surface: '#FFFFFF',
          inset: '#ECEAE2',
          border: '#DCD9CE',
          ink: '#12181B',
          muted: '#535E63',
          accent: '#0B5D4B',
          'accent-hover': '#084739',
          ledger: '#102A24',
          'ledger-border': '#1D4239',
          brass: '#B47B14',
          ok: '#0D6E52',
          'ok-bg': '#E5F3EE',
          warn: '#8F5400',
          'warn-bg': '#FCF1DA',
          danger: '#B42318',
          'danger-bg': '#FDECEB',
        },
      },
      fontFamily: {
        sans: ['"Public Sans Variable"', 'Public Sans', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', 'JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        // Escala fija en rem (operate.md): nada por debajo de 13 px.
        h1: ['1.375rem', { lineHeight: '1.25', fontWeight: '700', letterSpacing: '-0.02em' }],
        h2: ['1rem', { lineHeight: '1.35', fontWeight: '600' }],
        body: ['0.9375rem', { lineHeight: '1.5' }],
        input: ['1rem', { lineHeight: '1.5' }],
        meta: ['0.8125rem', { lineHeight: '1.4' }],
        figure: ['2.25rem', { lineHeight: '1.1', fontWeight: '700', letterSpacing: '-0.02em' }],
      },
      boxShadow: {
        // Unica elevacion declarada: overlays sobre backdrop. Las tarjetas usan borde.
        overlay: '0 16px 40px rgba(18, 24, 27, 0.14)',
      },
      transitionTimingFunction: {
        ubii: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(24px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
      },
      animation: {
        'fade-in': 'fadeIn 150ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards',
        'slide-up': 'slideUp 200ms cubic-bezier(0.2, 0.8, 0.2, 1)',
      },
    },
  },
  plugins: [],
};
