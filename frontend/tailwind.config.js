/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        panel: 'var(--panel)',
        panelAlt: 'var(--panel-alt)',
        borderCol: 'var(--border)',
        txt: 'var(--text)',
        muted: 'var(--muted)',
        codeBg: 'var(--code-bg)',
        violetAccent: 'var(--violet)',
        cyanGlow: 'var(--cyan)',
        healthy: 'var(--healthy)',
        degraded: 'var(--degraded)',
        critical: 'var(--critical)',
      },
      fontFamily: {
        sans: ['Aeonik', 'Aeonik Regular', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['Aeonik', 'Aeonik Regular', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
