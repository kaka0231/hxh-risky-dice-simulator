/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        gi: {
          dark: "#0D0B14",
          panel: "#171224",
          gold: "#E8C36A",
          emerald: "#10B981",
          crimson: "#C81E2B",
        },
      },
    },
  },
  plugins: [],
};
