import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        synapse: {
          void: "#020617",     // slate-950
          primary: "#6366f1",  // indigo-500
          accent: "#22d3ee",   // cyan-400
          warning: "#fbbf24",  // amber-400
          breaking: "#f43f5e", // rose-500
          safe: "#34d399",     // emerald-400
        },
      },
      boxShadow: {
        "glow-indigo": "0 0 24px -4px rgba(99, 102, 241, 0.45)",
        "glow-cyan": "0 0 24px -4px rgba(34, 211, 238, 0.40)",
        "glow-amber": "0 0 24px -4px rgba(251, 191, 36, 0.40)",
        "glow-rose": "0 0 24px -4px rgba(244, 63, 94, 0.50)",
        "glow-emerald": "0 0 24px -4px rgba(52, 211, 153, 0.40)",
      },
      keyframes: {
        "glow-pulse": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.75", transform: "scale(1.02)" },
        },
        shockwave: {
          "0%": { transform: "scale(0.85)", opacity: "0.8" },
          "100%": { transform: "scale(2.1)", opacity: "0" },
        },
      },
      animation: {
        "glow-pulse": "glow-pulse 2.4s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        shockwave: "shockwave 1.8s cubic-bezier(0, 0, 0.2, 1) infinite",
      },
    },
  },
  plugins: [],
};

export default config;
