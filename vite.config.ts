import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// 開発時は `npm run dev:worker`（wrangler dev, :8787）と `npm run dev`（vite）を並べて起動する。
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist/client" },
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true },
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
