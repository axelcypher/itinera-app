import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Wanderlog's coral accent.
        brand: {
          50: '#fff3f0',
          100: '#ffe3dc',
          200: '#ffc6b8',
          300: '#ff9f89',
          400: '#fb7a5f',
          500: '#f75940',
          600: '#e2432a',
          700: '#bd3420',
          800: '#992d1f',
          900: '#7d2a1f',
        },
        ink: {
          DEFAULT: '#1f2328',
          // Both meet WCAG AA (4.5:1) on white; soft is for secondary text, not decoration.
          muted: '#565d68',
          // ~5:1 on white, still ≥ 4.5:1 on the gray-50/100 card backgrounds.
          soft: '#646b75',
        },
        canvas: '#f3f4f5',
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        // Headlines of the presentation mode (loaded with its page only).
        display: ['"Fraunces Variable"', 'Georgia', 'serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.08)',
        pop: '0 12px 32px -8px rgba(16,24,40,.25), 0 4px 8px -4px rgba(16,24,40,.08)',
      },
    },
  },
  plugins: [
    // The map's statistics lay out by the map's own width (a container query), not the window's: from
    // 960 px their column leaves room for the place card centred at the bottom.
    plugin(({ addVariant }) => addVariant('map-wide', '@container (min-width: 960px)')),
  ],
} satisfies Config;
