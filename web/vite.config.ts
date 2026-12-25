import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run api` serves /api on this machine while developing.
export default defineConfig({ plugins: [react()], server: { proxy: { "/api": "http://127.0.0.1:8787" } } });
