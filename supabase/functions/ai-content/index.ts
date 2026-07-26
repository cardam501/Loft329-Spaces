// AI content-creation endpoint with role-based guardrails.
// Philanthropic + non-member roles are HARD-BLOCKED at the backend regardless
// of what the client sends. Authoritative role check via can_create_content().
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: "unauthenticated" }), {
        status: 401, headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const prompt: string = body.prompt ?? "";
    const privacyMode: "shared" | "partial" | "full" = body.privacy_mode ?? "shared";

    // === BACKEND ENFORCEMENT ===
    // Authoritative role-based gate. Philanthropic + non-member => false.
    const { data: allowed, error: rpcErr } = await supabase.rpc("can_create_content", {
      _user_id: user.id,
      _privacy_mode: privacyMode,
    });
    if (rpcErr) {
      return new Response(JSON.stringify({ error: rpcErr.message }), {
        status: 500, headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    if (!allowed) {
      // Check role to give a precise reason
      const { data: roles } = await supabase
        .from("app_roles").select("role").eq("user_id", user.id);
      const roleSet = new Set((roles ?? []).map((r) => r.role));
      const isPhilanthropic = roleSet.has("philanthropic");

      return new Response(JSON.stringify({
        error: "content_creation_blocked",
        blocked: true,
        reason: isPhilanthropic ? "philanthropic_collaborative_only" : "membership_required",
        message: isPhilanthropic
          ? "Philanthropic access does not permit AI content creation, especially in collaborative/shared mode. Please contact an admin if you believe this is a mistake."
          : "You are not a member yet. Please upgrade your membership from the Upgrade tab to use AI content creation.",
        redirect: "/dashboard?tab=upgrade",
      }), {
        status: 403, headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Allowed — call Lovable AI Gateway
    const aiKey = Deno.env.get("LOVABLE_API_KEY");
    if (!aiKey) {
      return new Response(JSON.stringify({ error: "AI gateway not configured" }), {
        status: 500, headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${aiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: "You are a helpful assistant for Loft329 members." },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!aiResp.ok) {
      const t = await aiResp.text();
      return new Response(JSON.stringify({ error: "ai_failed", detail: t }), {
        status: 502, headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const data = await aiResp.json();
    const text = data?.choices?.[0]?.message?.content ?? "";
    return new Response(JSON.stringify({ content: text }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500, headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
