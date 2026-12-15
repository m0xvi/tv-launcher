/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: { extend: { opacity: { 8: '0.08', 12: '0.12', 72: '0.72' } } },
  plugins: [],
};
