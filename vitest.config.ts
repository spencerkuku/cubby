import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: { ADMIN_TOKEN: "test-admin-token-0123456789", TEST_MIGRATIONS: migrations },
          // The built dashboard / viewer HTML isn't available in tests; a stub stands in for it.
          serviceBindings: {
            ASSETS: async (req: Request) => new Response(`<!doctype html><title>asset ${new URL(req.url).pathname}</title>`, { headers: { "content-type": "text/html" } }),
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/apply-migrations.ts"] },
  };
});
