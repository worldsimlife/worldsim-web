import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const shim = (name: string) =>
  fileURLToPath(new URL(`./src/shims/${name}`, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: "@hatch/space-sdk/client", replacement: shim("space-sdk-client.tsx") },
      { find: "@hatch/space-sdk/fields", replacement: shim("space-sdk-fields.ts") },
      { find: "tailwindcss-safe-area", replacement: shim("safe-area.css") },
    ],
  },
  server: {
    proxy: { "/api": "http://localhost:8787" },
  },
});
