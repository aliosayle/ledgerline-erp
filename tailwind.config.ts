import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          navy: '#0A2540',
          ink: '#0B1F33',
          teal: '#0F766E',
          tealBright: '#14B8A6',
          slate: '#334155',
          mist: '#E8EEF5',
          paper: '#F3F6FA',
        },
      },
      fontFamily: {
        display: ['"Sora"', 'ui-sans-serif', 'sans-serif'],
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'sans-serif'],
      },
      boxShadow: {
        shell: '0 18px 40px -24px rgba(10, 37, 64, 0.45)',
      },
    },
  },
  plugins: [],
} satisfies Config;
