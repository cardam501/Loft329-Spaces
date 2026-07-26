import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/auth-project")({
  server: {
    handlers: {
      GET: async () => {
        const projectRef = process.env.SUPABASE_PROJECT_ID
          ?? process.env.VITE_SUPABASE_PROJECT_ID
          ?? (() => {
            const url = process.env.SUPABASE_URL;
            if (!url) return null;
            try {
              return new URL(url).hostname.split(".")[0] ?? null;
            } catch {
              return null;
            }
          })();

        return new Response(JSON.stringify({ projectRef }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});