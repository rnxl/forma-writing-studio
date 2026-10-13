import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// Standalone browser build. The Sites deployment uses vite.config.ts.
export default defineConfig({
  root: fileURLToPath(new URL("./static-app", import.meta.url)),
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  plugins: [react()],
  base: "./",
  build: {
    outDir: fileURLToPath(new URL("./static-dist", import.meta.url)),
    emptyOutDir: true,
  },
  worker: {
    format: "es",
  },
});
