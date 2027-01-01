import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { previewMockPlugin } from "./preview-mock.ts";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [react(), previewMockPlugin()],
  server: {
    host: "127.0.0.1",
    port: 4178,
    strictPort: true,
    open: false,
  },
});
