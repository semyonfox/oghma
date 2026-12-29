import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: import.meta.dirname,
  resolve: { alias: { "@": resolve(import.meta.dirname, "../../src") } },
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", port: 3321, strictPort: true, hmr: false, watch: null },
});
