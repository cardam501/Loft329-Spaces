import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type NotificationRow = {
  id: string;
  user_id: string | null;
  business_id: string | null;
  title: string | null;
  message: string | null;
  type: string | null;
  email_template_key: string | null;
  email_dispatched_at: string | null;
  action_url: string | null;
  metadata: Record<string, unknown> | null;
};

const TEMPLATE_SUBJECTS: Record<string, string> = {
  booking_created: "Your booking request has been received",
  booking_confirmed: "Your booking is confirmed",
  booking_cancelled: "Your booking was cancelled",
  ticket_purchased: "Your ticket purchase is confirmed",
  membership_purchased: "Welcome — your membership is active",
  membership_cancelled: "Your membership has been cancelled",
  event_updated: "An event you're attending has been updated",
  event_cancelled: "An event you're attending has been cancelled",
  message_received: "You have a new message",
};

function renderHtml(row: NotificationRow, recipientLabel: "user" | "admin") {
  const title = row.title ?? TEMPLATE_SUBJECTS[row.email_template_key ?? ""] ?? "Notification";
  const message = row.message ?? "";
  const cta = row.action_url
    ? `<p style="margin-top:24px"><a href="${row.action_url}" style="background:#111;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block">View details</a></p>`
    : "";
  const header =
    recipientLabel === "admin"
      ? `<p style="color:#6b7280;font-size:12px;margin:0 0 8px">Business admin notification</p>`
      : "";
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f9fafb;padding:24px">
    <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;border:1px solid #e5e7eb">
      ${header}
      <h1 style="font-size:20px;margin:0 0 12px;color:#111">${title}</h1>
      <p style="color:#374151;line-height:1.6;margin:0">${message}</p>
      ${cta}
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:32px 0"/>
      <p style="color:#9ca3af;font-size:12px;margin:0">Sent automatically. Do not reply.</p>
    </div>
  </body></html>`;
}

async function sendResend(to: string, subject: string, html: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY not configured");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from: "Loft <onboarding@resend.dev>",
      to: [to],
      subject,
      html,
      reply_to: "loft329highwood@gmail.com",
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Resend ${res.status}: ${body}`);
  }
  return res.json();
}

export const Route = createFileRoute("/api/public/email/dispatch")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let notificationId: string | null = null;
        try {
          const body = (await request.json()) as { notification_id?: string };
          notificationId = body.notification_id ?? null;
        } catch {
          return new Response("Bad request", { status: 400 });
        }
        if (!notificationId) return new Response("Missing id", { status: 400 });

        const { data: notif, error } = await supabaseAdmin
          .from("notifications")
          .select(
            "id,user_id,business_id,title,message,type,email_template_key,email_dispatched_at,action_url,metadata"
          )
          .eq("id", notificationId)
          .maybeSingle();
        if (error || !notif) return new Response("Not found", { status: 404 });

        const row = notif as unknown as NotificationRow;
        if (row.email_dispatched_at) return Response.json({ ok: true, skipped: "already_sent" });
        if (!row.email_template_key) return Response.json({ ok: true, skipped: "no_template" });

        const subject =
          row.title || TEMPLATE_SUBJECTS[row.email_template_key] || "Notification";

        const recipients: { email: string; label: "user" | "admin" }[] = [];

        // Recipient 1: the notified user
        if (row.user_id) {
          const { data: userRes } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
          const email = userRes?.user?.email;
          if (email) recipients.push({ email, label: "user" });
        }

        // Recipient 2..N: business admins for this notification's business
        if (row.business_id) {
          const { data: adminRoles } = await supabaseAdmin
            .from("app_roles")
            .select("user_id")
            .eq("business_id", row.business_id)
            .eq("role", "admin");
          const adminIds = (adminRoles ?? []).map((r) => (r as { user_id: string }).user_id);
          for (const uid of adminIds) {
            if (uid === row.user_id) continue; // avoid duplicate to same person
            const { data: adminUser } = await supabaseAdmin.auth.admin.getUserById(uid);
            const email = adminUser?.user?.email;
            if (email) recipients.push({ email, label: "admin" });
          }
        }

        const results: { to: string; ok: boolean; error?: string }[] = [];
        for (const r of recipients) {
          try {
            await sendResend(r.email, subject, renderHtml(row, r.label));
            results.push({ to: r.email, ok: true });
          } catch (e) {
            results.push({ to: r.email, ok: false, error: (e as Error).message });
          }
        }

        await supabaseAdmin
          .from("notifications")
          .update({ email_dispatched_at: new Date().toISOString() })
          .eq("id", row.id);

        return Response.json({ ok: true, sent: results });
      },
    },
  },
});
