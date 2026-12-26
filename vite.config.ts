import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { readFileSync } from "fs";

const { version } = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf-8"));

/**
 * The packaged app carries its typeface: waiting on Google Fonts holds up the
 * first paint on a slow TV, and shows the wrong face entirely when offline.
 */
const bundledFont = (): Plugin => ({
  name: "movway-bundled-font",
  transformIndexHtml: (html) => html.replace(/\s*<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>/g, ""),
});

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  // Surfaced in the UI so a running build can be identified on sight — the
  // difference between "the fix does not work" and "that is the old APK".
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), mode === "development" && componentTagger(), !!process.env.VITE_NATIVE && bundledFont()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
}));
