import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          /** Near-black ink — primary chrome */
          ink: '#141820',
          /** Elevated panel */
          panel: '#1C2430',
          /** Legacy alias kept for gradual migration */
          navy: '#141820',
          /** Steel accent — buttons, active, links */
          steel: '#3A6D9B',
          /** Legacy teal mapped to steel so old class names stay coherent */
          teal: '#3A6D9B',
          tealBright: '#4A84B5',
          slate: '#5C6675',
          mist: '#E6E9EE',
          paper: '#F4F5F7',
          line: '#D5DAE2',
        },
      },
      fontFamily: {
        display: ['"Archivo"', 'ui-sans-serif', 'sans-serif'],
        sans: ['"Source Sans 3"', 'ui-sans-serif', 'sans-serif'],
      },
      boxShadow: {
        /** Single soft elevation — no multi-layer stacks */
        shell: '0 12px 28px -18px rgba(20, 24, 32, 0.35)',
      },
      borderRadius: {
        brand: '6px',
      },
    },
  },
  plugins: [],
} satisfies Config;
