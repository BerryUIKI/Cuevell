/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./startup.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        /* Cuevell semantic tokens (src/styles/tokens.css). */
        bg: 'var(--bg)',
        panel: 'var(--panel)',
        text: 'var(--text)',
        secondary: 'var(--secondary)',
        line: 'var(--line)',
        focus: 'var(--focus)',
        hover: 'var(--hover)',
        'nav-active': 'var(--nav-active)',
        'on-accent': 'var(--on-accent)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        success: 'var(--success)',
        warning: 'var(--warning)',
        danger: 'var(--danger)',
        brand: {
          blue: '#0038ff',
          deep: '#08086b',
          ink: '#111111',
        },
        /* Legacy palette retained for existing views. */
        canvas: {
          bg: '#0f172a',
          grid: '#1e293b',
          card: '#1e293b',
          border: '#334155',
        }
      },
      fontFamily: {
        display: ['Manrope', 'system-ui', 'sans-serif'],
        ui: ['Geist', 'system-ui', '"Microsoft YaHei"', '"PingFang SC"', 'sans-serif'],
        data: ['"Geist Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        control: 'var(--radius-control)',
        card: 'var(--radius-card)',
        dialog: 'var(--radius-dialog)',
      },
      boxShadow: {
        composer: 'var(--shadow-composer)',
        dialog: 'var(--shadow-dialog)',
      },
      transitionDuration: {
        fast: 'var(--motion-fast)',
        base: 'var(--motion-base)',
        slow: 'var(--motion-slow)',
      },
      spacing: {
        header: 'var(--header-height)',
        footer: 'var(--footer-height)',
        rail: 'var(--rail-width)',
        'rail-expanded': 'var(--rail-expanded-width)',
        sidebar: 'var(--sidebar-width)',
      },
    },
  },
  plugins: [],
}
