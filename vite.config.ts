// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// On Vercel we disable the Cloudflare plugin so the build emits a plain
// Node-compatible SSR bundle at dist/server/server.js, which our
// api/index.mjs serverless function then wraps. See vercel.json.
const isVercel = process.env.VERCEL === "1" || process.env.DEPLOY_TARGET === "vercel";

export default defineConfig({
  ...(isVercel ? { cloudflare: false } : {}),
  tanstackStart: {
    server: { entry: "server" },
  },
});
