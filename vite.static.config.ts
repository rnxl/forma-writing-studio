import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Standalone browser build. The Sites deployment uses vite.config.ts.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "static-dist",
  },
  worker: {
    format: "es",
  },
});
