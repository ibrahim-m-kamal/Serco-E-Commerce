import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

const BACKEND_ORIGIN = process.env.VITE_DEV_PROXY_TARGET || "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [reactRouter()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: BACKEND_ORIGIN,
        changeOrigin: true,
      },
      "/media": {
        target: BACKEND_ORIGIN,
        changeOrigin: true,
      },
    },
  },
});
