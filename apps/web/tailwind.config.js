/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#080808",
        panel: "#171717",
        line: "#2a2a2a",
        brand: { DEFAULT: "#E50914", dark: "#A80000" },
      },
      boxShadow: { neon: "0 0 18px rgba(229,9,20,.28)" },
      keyframes: { fadeUp: { "0%": { opacity: 0, transform: "translateY(8px)" }, "100%": { opacity: 1, transform: "none" } } },
      animation: { fadeUp: "fadeUp .35s ease both" },
    },
  },
  plugins: [],
};
