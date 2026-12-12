/** @type {import('tailwindcss').Config} */
export default {
  // Scansiona tutti i file HTML e React per includere solo le classi Tailwind usate
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
};
