import { cloudflare } from "@cloudflare/vite-plugin";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [preact(), cloudflare()],
  environments: {
    client: {
      build: {
        rollupOptions: {
          // The dashboard and the standalone document viewer.
          input: { main: "index.html", viewer: "viewer.html" },
        },
      },
    },
  },
});
