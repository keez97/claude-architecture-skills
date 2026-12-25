import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/app/**/*.{ts,tsx}", "./src/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#f1f7f4",
          100: "#dcebe3",
          500: "#2f7d5b",
          600: "#256549",
          700: "#1d4f3a",
        },
      },
      gridTemplateColumns: {
        rota: "12rem repeat(7, minmax(0, 1fr))",
      },
    },
  },
  plugins: [],
};

export default config;
