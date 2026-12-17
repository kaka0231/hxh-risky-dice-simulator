import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    preserveSymlinks: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-three": ["three"],
          "vendor-react": ["react", "react-dom"],
          "vendor-ui": ["lucide-react", "@react-oauth/google"],
        },
      },
    },
  },
});
