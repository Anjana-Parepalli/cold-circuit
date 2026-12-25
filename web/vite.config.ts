import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run api` serves /api on this machine while developing.
// No embedded assets: the site's content security policy allows files from its own address only.
export default defineConfig({ plugins: [react()], build: { assetsInlineLimit: 0 }, server: { proxy: { "/api": "http://127.0.0.1:8787" } } });
