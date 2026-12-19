import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Relative asset URLs let the same build work at a user site
  // (https://user.github.io/), a project page (/repo/), or a custom domain.
  base: "./",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
  build: {
    // Three.js is split into a lazy 3D chunk. The remaining entry chunk is
    // dominated by mathjs and KaTeX, which are needed for the first render.
    chunkSizeWarningLimit: 1400,
  },
});
