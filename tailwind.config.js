/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        bg: {
          DEFAULT: '#0b0e11',
          surface: '#12161c',
          elevated: '#1a1f2a',
        },
        surface: '#12161c',
        elevated: '#1a1f2a',
        border: {
          DEFAULT: '#1e2329',
          strong: '#2b3139',
          light: '#2b3139',
        },
        text: {
          DEFAULT: '#eaecef',
          muted: '#848e9c',
          dim: '#5e6673',
        },
        muted: '#848e9c',
        dim: '#5e6673',
        accent: {
          DEFAULT: '#2eaadc',
          dim: '#2eaadc',
          glow: '#2eaadc',
        },
        yellow: '#f0b90b',
        cyan: '#2eaadc',
        green: '#0ecb81',
        red: '#f6465d',
        signal: {
          green: '#0ecb81',
          red: '#f6465d',
        },
        'green-bg': 'rgba(14, 203, 129, 0.08)',
        'red-bg': 'rgba(246, 70, 93, 0.08)',
        'yellow-bg': 'rgba(240, 185, 11, 0.1)',
        'cyan-bg': 'rgba(46, 170, 220, 0.1)',
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['JetBrains Mono', 'SF Mono', 'Fira Code', 'Consolas', 'monospace'],
      },
      fontSize: {
        '2xs': ['10px', '14px'],
        xs: ['11px', '16px'],
        sm: ['13px', '18px'],
        base: ['14px', '20px'],
        lg: ['16px', '22px'],
        xl: ['18px', '26px'],
        '2xl': ['22px', '28px'],
        '3xl': ['28px', '34px'],
        '4xl': ['36px', '42px'],
      },
      borderRadius: {
        sm: '2px',
        DEFAULT: '4px',
        md: '4px',
        lg: '4px',
        xl: '4px',
        '2xl': '4px',
        '3xl': '4px',
      },
      boxShadow: {
        sm: 'none',
        DEFAULT: 'none',
        md: 'none',
        lg: 'none',
        xl: 'none',
        '2xl': 'none',
      },
      letterSpacing: {
        tightest: '-0.04em',
      },
      animation: {
        'fade-up':    'fadeUp 0.7s cubic-bezier(0.22, 1, 0.36, 1) forwards',
        'fade-in':    'fadeIn 0.6s ease-out forwards',
        'ticker':     'ticker 40s linear infinite',
      },
      keyframes: {
        fadeUp: {
          '0%':   { opacity: '0', transform: 'translateY(18px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
        ticker: {
          '0%':   { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
      },
    },
  },
  plugins: [],
};
