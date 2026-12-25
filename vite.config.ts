import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Static single-page site: no backend, no environment variables.
export default defineConfig({
  plugins: [react(), tailwindcss()],
});
