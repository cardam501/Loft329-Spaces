import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertModuleEnabled } from "@/lib/module-access";

// Space ids that are also booking-type ids (drive existing block rules in
// validate_booking — e.g. Suite B booking blocks Studio B + Office A + B).
const SPACE_BOOKING_TYPES = new Set(["studio-b", "suite-b", "full-suite"]);

type EventPricingBreakdown = {
  hours: number;
  spaceCost: number;
  cleaningFee: number;
  total: number;
};

async function computeEventSpacePrice(
  spaceId: string,
  startIso: string,
  endIso: string,
  attendees: number,
): Promise<EventPricingBreakdown> {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const hours = Math.max(0, (end.getTime() - start.getTime()) / 3_600_000);

  const { data: space } = await supabaseAdmin
    .from("spaces")
    .select("base_hourly_rate,business_id")
    .eq("id", spaceId)
    .maybeSingle();
  const rate = Number((space as { base_hourly_rate: number } | null)?.base_hourly_rate ?? 0);
  const spaceCost = rate * hours;
  const businessId = (space as { business_id?: string } | null)?.business_id;

  const { data: policy } = businessId
    ? await supabaseAdmin
      .from("booking_policies")
      .select("value")
      .eq("business_id", businessId)
      .eq("key", "cleaning_fee")
      .maybeSingle()
    : { data: null };
  const cfg = (policy?.value as { amount?: number; min_hours?: number; min_attendees?: number } | undefined) ?? {};
  const cleaningTriggered =
    (cfg.min_hours !== undefined && hours >= cfg.min_hours) ||
    (cfg.min_attendees !== undefined && attendees >= cfg.min_attendees);
  const cleaningFee = cleaningTriggered ? Number(cfg.amount ?? 0) : 0;

  return {
    hours,
    spaceCost: Math.round(spaceCost * 100) / 100,
    cleaningFee: Math.round(cleaningFee * 100) / 100,
    total: Math.round((spaceCost + cleaningFee) * 100) / 100,
  };
}

// Pricing preview — used by the create form
export const previewEventPricing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { spaceId: string; startTime: string; endTime: string; attendees: number }) => {
    if (Number.isNaN(Date.parse(d.startTime)) || Number.isNaN(Date.parse(d.endTime))) {
      throw new Error("Invalid times");
    }
    if (new Date(d.endTime) <= new Date(d.startTime)) throw new Error("End must be after start");
    return d;
  })
  .handler(async ({ data }) => computeEventSpacePrice(data.spaceId, data.startTime, data.endTime, data.attendees));

// Check if a user can host events
export const canHostEvent = createServerFn({ method: "POST" })
  .inputValidator((d: { userId: string }) => d)
  .handler(async ({ data }) => {
    const { data: result, error } = await supabaseAdmin.rpc("can_host_event", {
      _user_id: data.userId,
    });
    if (error) throw new Error(error.message);
    return { allowed: !!result };
  });

// Create an event AND its blocking reservation in one step.
// The booking row makes the event show up on the booking calendar and
// inherits all existing conflict / Suite-B / Studio-B rules from validate_booking.
export const createEventWithBooking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    title: string;
    description: string;
    category?: string | null;
    bannerUrl?: string | null;
    spaceId: string;
    locationType: "in_person" | "online" | "hybrid";
    locationDetails?: string | null;
    onlineUrl?: string | null;
    participation: "everyone" | "members_only" | "non_members_only";
    startTime: string;
    endTime: string;
    capacity: number;
    isPublic: boolean;
    ticketPrice: number;
    tags: string[];
    servesAlcohol: boolean;
    isHighRisk: boolean;
    requiresInsurance: boolean;
    insuranceDocumentUrl?: string | null;
  }) => {
    if (!d.title?.trim() || d.title.length > 200) throw new Error("Invalid title");
    if (!d.description?.trim() || d.description.length > 5000) throw new Error("Invalid description");
    if (!d.spaceId?.trim()) throw new Error("Space required");
    if (Number.isNaN(Date.parse(d.startTime)) || Number.isNaN(Date.parse(d.endTime))) throw new Error("Invalid times");
    if (new Date(d.endTime) <= new Date(d.startTime)) throw new Error("End must be after start");
    if (!Number.isFinite(d.capacity) || d.capacity < 1 || d.capacity > 100000) throw new Error("Invalid capacity");
    if (!Number.isFinite(d.ticketPrice) || d.ticketPrice < 0) throw new Error("Invalid ticket price");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;

    const { data: canHost } = await supabaseAdmin.rpc("can_host_event", { _user_id: userId });
    if (!canHost) throw new Error("You do not have permission to host events");

    const price = await computeEventSpacePrice(data.spaceId, data.startTime, data.endTime, data.capacity);
    const bookingTypeId = SPACE_BOOKING_TYPES.has(data.spaceId) ? data.spaceId : null;

    // Step 1 — create the blocking booking. validate_booking will refuse on conflict.
    const { data: booking, error: bErr } = await supabaseAdmin
      .from("bookings")
      .insert({
        space_id: data.spaceId,
        booking_type_id: bookingTypeId,
        user_id: userId,
        title: `Event: ${data.title.trim()}`,
        description: data.description.trim().slice(0, 500),
        start_time: data.startTime,
        end_time: data.endTime,
        privacy_mode: "full",
        attendees: data.capacity,
        is_event: true,
        is_private: false,
        status: "confirmed",
        payment_status: "completed",
        hourly_rate: price.hours ? price.spaceCost / price.hours : 0,
        privacy_addon: 0,
        cleaning_fee: price.cleaningFee,
        total_amount: price.total,
      } as never)
      .select("id")
      .single();
    if (bErr) throw new Error(bErr.message);
    const bookingId = (booking as { id: string }).id;

    // Step 2 — create the event row pointing at the booking.
    const reviewStatus = data.requiresInsurance ? "pending_review" : "approved";
    const { data: evt, error: eErr } = await supabaseAdmin
      .from("events")
      .insert({
        title: data.title.trim(),
        description: data.description.trim(),
        category: data.category?.trim() || null,
        banner_url: data.bannerUrl?.trim() || null,
        space_id: data.spaceId,
        location_type: data.locationType,
        location_details: data.locationDetails?.trim() || null,
        online_url: (data.locationType === "online" || data.locationType === "hybrid")
          ? data.onlineUrl?.trim() ?? null
          : null,
        participation: data.participation,
        start_time: data.startTime,
        end_time: data.endTime,
        capacity: data.capacity,
        tickets_total: data.capacity,
        is_public: data.isPublic,
        ticket_price: data.ticketPrice,
        tags: data.tags,
        created_by: userId,
        host_id: userId,
        booking_type: "member",
        event_status: data.requiresInsurance ? "pending" : "published",
        serves_alcohol: data.servesAlcohol,
        is_high_risk: data.isHighRisk,
        requires_insurance: data.requiresInsurance,
        insurance_document_url: data.insuranceDocumentUrl ?? null,
        review_status: reviewStatus,
        booking_id: bookingId,
        space_cost: price.spaceCost,
        cleaning_fee: price.cleaningFee,
      } as never)
      .select("id")
      .single();

    if (eErr) {
      await supabaseAdmin.from("bookings").delete().eq("id", bookingId);
      throw new Error(eErr.message);
    }

    return { eventId: (evt as { id: string }).id, bookingId, price };
  });

// Claim a free ticket (immediately confirmed)
export const claimFreeTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; quantity?: number }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    const qty = Math.floor(d.quantity ?? 1);
    if (!Number.isFinite(qty) || qty < 1 || qty > 20) throw new Error("Quantity must be between 1 and 20");
    return { eventId: d.eventId, quantity: qty };
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;

    // Verify event exists, is free or has free tickets
    const { data: evt } = await supabaseAdmin
      .from("events")
      .select("id, ticket_price, event_status, capacity, tickets_total, tickets_sold")
      .eq("id", data.eventId)
      .maybeSingle();
    if (!evt) throw new Error("Event not found");
    if (evt.event_status === "cancelled") throw new Error("Event cancelled");

    const cap = (evt.tickets_total ?? evt.capacity) as number;
    const remaining = cap > 0 ? cap - ((evt.tickets_sold as number) ?? 0) : Number.MAX_SAFE_INTEGER;
    if (remaining <= 0) throw new Error("Sold out");
    if (data.quantity > remaining) throw new Error(`Only ${remaining} ticket(s) remaining`);

    // Don't double-claim
    const { data: existing } = await supabaseAdmin
      .from("event_tickets")
      .select("id")
      .eq("event_id", data.eventId)
      .eq("user_id", userId)
      .neq("status", "refunded")
      .neq("status", "cancelled")
      .maybeSingle();
    if (existing) throw new Error("You already have a ticket");

    const isFree = !evt.ticket_price || Number(evt.ticket_price) === 0;
    if (!isFree) throw new Error("This event requires payment");

    const { data: ticket, error } = await supabaseAdmin
      .from("event_tickets")
      .insert({
        event_id: data.eventId,
        user_id: userId,
        ticket_type: "free",
        status: "confirmed",
        amount_paid: 0,
        quantity: data.quantity,
        confirmed_at: new Date().toISOString(),
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    // Notify user
    await supabaseAdmin.from("notifications").insert({
      user_id: userId,
      title: "Ticket confirmed",
      message: data.quantity > 1
        ? `Your ${data.quantity} free tickets are confirmed.`
        : "Your free ticket is confirmed.",
      type: "success",
      event_id: data.eventId,
    } as never);

    // Audit: record free-ticket purchase in the event access log
    try {
      await supabaseAdmin.from("event_access_log").insert({
        event_id: data.eventId,
        user_id: userId,
        action: "purchase_free",
        effective_price: 0,
        source: "claimFreeTicket",
        metadata: { ticket_id: (ticket as { id: string }).id, quantity: data.quantity },
      } as never);
    } catch (err) {
      console.error("[event_access_log_fail] claimFreeTicket", err);
    }

    return { ticketId: (ticket as { id: string }).id };

  });

// Post an event message (host or admin)
export const postEventMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; body: string }) => {
    if (!d.body?.trim()) throw new Error("Empty message");
    if (d.body.length > 2000) throw new Error("Message too long");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId, supabase } = context;

    const { data: msg, error } = await supabase
      .from("event_messages")
      .insert({
        event_id: data.eventId,
        author_id: userId,
        body: data.body.trim(),
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    // Notify ticket holders
    const { data: tickets } = await supabaseAdmin
      .from("event_tickets")
      .select("user_id")
      .eq("event_id", data.eventId)
      .in("status", ["confirmed", "checked_in"]);

    if (tickets?.length) {
      const notifs = (tickets as { user_id: string }[]).map((t) => ({
        user_id: t.user_id,
        title: "New event update",
        message: data.body.slice(0, 140),
        type: "info" as const,
        event_id: data.eventId,
      }));
      await supabaseAdmin.from("notifications").insert(notifs as never);
    }

    return { id: (msg as { id: string }).id };
  });

// Admin: cancel an event (refund flagged, attendees notified)
export const adminCancelEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; reason?: string }) => d)
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    // Verify admin
    const { data: roles } = await supabaseAdmin
      .from("app_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: evtRow } = await supabaseAdmin
      .from("events").select("booking_id").eq("id", data.eventId).maybeSingle();
    await supabaseAdmin
      .from("events")
      .update({
        event_status: "cancelled",
        cancelled_at: new Date().toISOString(),
        cancellation_reason: data.reason ?? null,
      } as never)
      .eq("id", data.eventId);

    const adminBookingId = (evtRow as { booking_id: string | null } | null)?.booking_id;
    if (adminBookingId) {
      await supabaseAdmin
        .from("bookings")
        .update({ status: "cancelled", cancellation_reason: data.reason ?? "Event cancelled by admin", admin_override: true } as never)
        .eq("id", adminBookingId);
    }

    const { data: tickets } = await supabaseAdmin
      .from("event_tickets")
      .select("user_id")
      .eq("event_id", data.eventId);

    if (tickets?.length) {
      const notifs = (tickets as { user_id: string }[]).map((t) => ({
        user_id: t.user_id,
        title: "Event cancelled",
        message: data.reason ?? "An event you were attending has been cancelled.",
        type: "warning" as const,
        event_id: data.eventId,
      }));
      await supabaseAdmin.from("notifications").insert(notifs as never);
    }

    return { ok: true };
  });

// Admin: refund a ticket
export const adminRefundTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string }) => d)
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("user_id, event_id")
      .eq("id", data.ticketId)
      .maybeSingle();
    if (!ticket) throw new Error("Ticket not found");

    await supabaseAdmin
      .from("event_tickets")
      .update({ status: "refunded", refunded_at: new Date().toISOString() } as never)
      .eq("id", data.ticketId);

    await supabaseAdmin.from("notifications").insert({
      user_id: (ticket as { user_id: string }).user_id,
      title: "Ticket refunded",
      message: "Your event ticket has been refunded.",
      type: "info",
      event_id: (ticket as { event_id: string }).event_id,
    } as never);

    return { ok: true };
  });

// Host or admin: toggle check-in
export const toggleCheckIn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; checkedIn: boolean }) => d)
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { supabase } = context;
    const { error } = await supabase
      .from("event_tickets")
      .update({
        status: data.checkedIn ? "checked_in" : "confirmed",
        checked_in_at: data.checkedIn ? new Date().toISOString() : null,
      } as never)
      .eq("id", data.ticketId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Admin: grant or revoke event-host permission
export const adminSetHostPermission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string; active: boolean; source?: string; notes?: string; expiresAt?: string | null }) => d)
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId: adminId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles")
      .select("role")
      .eq("user_id", adminId)
      .eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { error } = await supabaseAdmin
      .from("event_host_permissions")
      .upsert(
        {
          user_id: data.userId,
          granted_by: adminId,
          source: data.source ?? "admin",
          active: data.active,
          notes: data.notes ?? null,
          expires_at: data.expiresAt ?? null,
        } as never,
        { onConflict: "user_id" },
      );
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Admin: adjust event capacity / ticket totals safely
export const adminAdjustEventCapacity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; capacity?: number; ticketsTotal?: number; ticketsFreeTotal?: number }) => d)
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: evt } = await supabaseAdmin
      .from("events")
      .select("id, tickets_sold, capacity, tickets_total")
      .eq("id", data.eventId)
      .maybeSingle();
    if (!evt) throw new Error("Event not found");

    const sold = Number((evt as { tickets_sold: number | null }).tickets_sold ?? 0);
    const newTotal = data.ticketsTotal ?? data.capacity;
    if (newTotal !== undefined && newTotal < sold) {
      throw new Error(`Cannot reduce below tickets already sold (${sold})`);
    }

    const patch: Record<string, number> = {};
    if (data.capacity !== undefined) patch.capacity = data.capacity;
    if (data.ticketsTotal !== undefined) patch.tickets_total = data.ticketsTotal;
    if (data.ticketsFreeTotal !== undefined) patch.tickets_free_total = data.ticketsFreeTotal;
    if (!Object.keys(patch).length) return { ok: true };

    const { error } = await supabaseAdmin.from("events").update(patch as never).eq("id", data.eventId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Admin: cancel a ticket without refund (e.g. no-show, free ticket)
export const adminCancelTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; reason?: string }) => d)
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("user_id, event_id")
      .eq("id", data.ticketId)
      .maybeSingle();
    if (!ticket) throw new Error("Ticket not found");

    const { error } = await supabaseAdmin
      .from("event_tickets")
      .update({ status: "cancelled", notes: data.reason ?? null } as never)
      .eq("id", data.ticketId);
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("notifications").insert({
      user_id: (ticket as { user_id: string }).user_id,
      title: "Ticket cancelled",
      message: data.reason ?? "Your ticket has been cancelled by an administrator.",
      type: "warning",
      event_id: (ticket as { event_id: string }).event_id,
    } as never);

    return { ok: true };
  });

// Build the attendee-facing reschedule message. Shared between server-side
// notification dispatch and the admin preview UI so what admins see is what
// attendees receive.
export function buildRescheduleMessage(eventTitle: string, startTimeIso: string, note?: string): string {
  const when = new Date(startTimeIso).toLocaleString();
  return `${eventTitle} has been rescheduled to ${when}.${note ? ` ${note}` : ""}`;
}

// Admin: reschedule an event and notify all ticket holders
export const adminRescheduleEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; startTime: string; endTime: string; note?: string }) => {
    if (Number.isNaN(Date.parse(d.startTime)) || Number.isNaN(Date.parse(d.endTime))) {
      throw new Error("Invalid times");
    }
    if (new Date(d.endTime) <= new Date(d.startTime)) throw new Error("End must be after start");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: evt } = await supabaseAdmin
      .from("events").select("id, title, booking_id").eq("id", data.eventId).maybeSingle();
    if (!evt) throw new Error("Event not found");

    const { error } = await supabaseAdmin
      .from("events")
      .update({ start_time: data.startTime, end_time: data.endTime } as never)
      .eq("id", data.eventId);
    if (error) throw new Error(error.message);

    const adminRescheduleBookingId = (evt as { booking_id: string | null }).booking_id;
    if (adminRescheduleBookingId) {
      const { error: bErr } = await supabaseAdmin
        .from("bookings")
        .update({ start_time: data.startTime, end_time: data.endTime, admin_override: true } as never)
        .eq("id", adminRescheduleBookingId);
      if (bErr) throw new Error(`Calendar reservation could not be moved: ${bErr.message}`);
    }

    const { data: tickets } = await supabaseAdmin
      .from("event_tickets")
      .select("user_id")
      .eq("event_id", data.eventId)
      .in("status", ["confirmed", "checked_in", "pending"]);

    const message = buildRescheduleMessage((evt as { title: string }).title, data.startTime, data.note);
    if (tickets?.length) {
      const notifs = (tickets as { user_id: string }[]).map((t) => ({
        user_id: t.user_id,
        title: "Event rescheduled",
        message,
        type: "info" as const,
        event_id: data.eventId,
      }));
      await supabaseAdmin.from("notifications").insert(notifs as never);
    }
    return { ok: true, notified: tickets?.length ?? 0 };
  });

// Admin: send a test reschedule notification to the calling admin only.
// Does NOT modify the event or notify any attendees — purely a preview.
export const adminSendRescheduleTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; startTime: string; note?: string }) => {
    if (Number.isNaN(Date.parse(d.startTime))) throw new Error("Invalid time");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: evt } = await supabaseAdmin
      .from("events").select("title").eq("id", data.eventId).maybeSingle();
    if (!evt) throw new Error("Event not found");

    const message = buildRescheduleMessage((evt as { title: string }).title, data.startTime, data.note);
    await supabaseAdmin.from("notifications").insert({
      user_id: userId,
      title: "Event rescheduled (test)",
      message,
      type: "info",
      event_id: data.eventId,
    } as never);
    return { ok: true, message };
  });

// Admin: set a ticket's status directly
export const adminSetTicketStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; status: "pending" | "confirmed" | "checked_in" | "cancelled" | "refunded"; note?: string }) => {
    const allowed = ["pending", "confirmed", "checked_in", "cancelled", "refunded"];
    if (!allowed.includes(d.status)) throw new Error("Invalid status");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("user_id, event_id")
      .eq("id", data.ticketId)
      .maybeSingle();
    if (!ticket) throw new Error("Ticket not found");

    const patch: Record<string, unknown> = { status: data.status };
    if (data.status === "confirmed") patch.confirmed_at = new Date().toISOString();
    if (data.status === "checked_in") patch.checked_in_at = new Date().toISOString();
    if (data.status === "refunded") patch.refunded_at = new Date().toISOString();
    if (data.note) patch.notes = data.note;

    const { error } = await supabaseAdmin
      .from("event_tickets").update(patch as never).eq("id", data.ticketId);
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("notifications").insert({
      user_id: (ticket as { user_id: string }).user_id,
      title: "Ticket updated",
      message: `Your ticket status is now ${data.status.replace("_", " ")}.`,
      type: data.status === "cancelled" || data.status === "refunded" ? "warning" : "info",
      event_id: (ticket as { event_id: string }).event_id,
    } as never);

    return { ok: true };
  });

// ---------------------------------------------------------------------------
// HOST MANAGEMENT TOOLS (Step 6)
// Hosts can manage their own events only. Admins keep override access.
// ---------------------------------------------------------------------------

async function assertCanManageEvent(userId: string, eventId: string): Promise<void> {
  const { data: roles } = await supabaseAdmin
    .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
  if (roles?.length) return;
  const { data: evt } = await supabaseAdmin
    .from("events").select("host_id, created_by").eq("id", eventId).maybeSingle();
  if (!evt) throw new Error("Event not found");
  const e = evt as { host_id: string | null; created_by: string };
  if (e.host_id !== userId && e.created_by !== userId) throw new Error("Not your event");
}

async function assertCanManageTicket(userId: string, ticketId: string): Promise<{ user_id: string; event_id: string; ticket_type: string; amount_paid: number; status: string; stripe_payment_intent_id: string | null }> {
  const { data: ticket } = await supabaseAdmin
    .from("event_tickets")
    .select("user_id, event_id, ticket_type, amount_paid, status, stripe_payment_intent_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket) throw new Error("Ticket not found");
  const t = ticket as { user_id: string; event_id: string; ticket_type: string; amount_paid: number; status: string; stripe_payment_intent_id: string | null };
  await assertCanManageEvent(userId, t.event_id);
  return t;
}

// Host: edit basic event details on their own event
export const hostUpdateEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    eventId: string;
    title?: string;
    description?: string;
    category?: string | null;
    banner_url?: string | null;
    location_details?: string | null;
    online_url?: string | null;
    tags?: string[];
  }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    if (d.title !== undefined && (!d.title.trim() || d.title.length > 200)) throw new Error("Invalid title");
    if (d.description !== undefined && (!d.description.trim() || d.description.length > 5000)) throw new Error("Invalid description");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    await assertCanManageEvent(context.userId, data.eventId);
    const patch: Record<string, unknown> = {};
    if (data.title !== undefined) patch.title = data.title.trim();
    if (data.description !== undefined) patch.description = data.description.trim();
    if (data.category !== undefined) patch.category = data.category;
    if (data.banner_url !== undefined) patch.banner_url = data.banner_url;
    if (data.location_details !== undefined) patch.location_details = data.location_details;
    if (data.online_url !== undefined) patch.online_url = data.online_url;
    if (data.tags !== undefined) patch.tags = data.tags;
    if (!Object.keys(patch).length) return { ok: true };
    const { error } = await supabaseAdmin.from("events").update(patch as never).eq("id", data.eventId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Host: cancel own event and notify attendees
export const hostCancelEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; reason?: string }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    await assertCanManageEvent(context.userId, data.eventId);
    const { data: evtRow } = await supabaseAdmin
      .from("events").select("booking_id").eq("id", data.eventId).maybeSingle();
    await supabaseAdmin.from("events").update({
      event_status: "cancelled",
      cancelled_at: new Date().toISOString(),
      cancellation_reason: data.reason ?? null,
    } as never).eq("id", data.eventId);

    // Release the calendar block
    const bookingId = (evtRow as { booking_id: string | null } | null)?.booking_id;
    if (bookingId) {
      await supabaseAdmin
        .from("bookings")
        .update({ status: "cancelled", cancellation_reason: data.reason ?? "Event cancelled" } as never)
        .eq("id", bookingId);
    }

    const { data: tickets } = await supabaseAdmin
      .from("event_tickets").select("user_id").eq("event_id", data.eventId);
    if (tickets?.length) {
      const notifs = (tickets as { user_id: string }[]).map((t) => ({
        user_id: t.user_id,
        title: "Event cancelled",
        message: data.reason ?? "An event you were attending has been cancelled by the host.",
        type: "warning" as const,
        event_id: data.eventId,
      }));
      await supabaseAdmin.from("notifications").insert(notifs as never);
    }
    return { ok: true };
  });

// Host: reschedule own event and notify attendees
export const hostRescheduleEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; startTime: string; endTime: string; note?: string }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    if (Number.isNaN(Date.parse(d.startTime)) || Number.isNaN(Date.parse(d.endTime))) throw new Error("Invalid times");
    if (new Date(d.endTime) <= new Date(d.startTime)) throw new Error("End must be after start");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    await assertCanManageEvent(context.userId, data.eventId);
    const { data: evt } = await supabaseAdmin
      .from("events").select("title, booking_id").eq("id", data.eventId).maybeSingle();
    if (!evt) throw new Error("Event not found");
    const { error } = await supabaseAdmin
      .from("events")
      .update({ start_time: data.startTime, end_time: data.endTime } as never)
      .eq("id", data.eventId);
    if (error) throw new Error(error.message);

    const hostRescheduleBookingId = (evt as { booking_id: string | null }).booking_id;
    if (hostRescheduleBookingId) {
      const { error: bErr } = await supabaseAdmin
        .from("bookings")
        .update({ start_time: data.startTime, end_time: data.endTime } as never)
        .eq("id", hostRescheduleBookingId);
      if (bErr) throw new Error(`Calendar reservation could not be moved: ${bErr.message}`);
    }

    const { data: tickets } = await supabaseAdmin
      .from("event_tickets").select("user_id").eq("event_id", data.eventId)
      .in("status", ["confirmed", "checked_in", "pending"]);
    const message = buildRescheduleMessage((evt as { title: string }).title, data.startTime, data.note);
    if (tickets?.length) {
      const notifs = (tickets as { user_id: string }[]).map((t) => ({
        user_id: t.user_id,
        title: "Event rescheduled",
        message,
        type: "info" as const,
        event_id: data.eventId,
      }));
      await supabaseAdmin.from("notifications").insert(notifs as never);
    }
    return { ok: true, notified: tickets?.length ?? 0 };
  });

// Host: adjust ticket capacity on own event (cannot drop below sold)
export const hostAdjustCapacity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; ticketsTotal: number }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    if (!Number.isFinite(d.ticketsTotal) || d.ticketsTotal < 1 || d.ticketsTotal > 100000) throw new Error("Invalid capacity");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    await assertCanManageEvent(context.userId, data.eventId);
    const { data: evt } = await supabaseAdmin
      .from("events").select("tickets_sold").eq("id", data.eventId).maybeSingle();
    if (!evt) throw new Error("Event not found");
    const sold = Number((evt as { tickets_sold: number | null }).tickets_sold ?? 0);
    if (data.ticketsTotal < sold) throw new Error(`Cannot reduce below tickets already sold (${sold})`);
    const { error } = await supabaseAdmin
      .from("events")
      .update({ tickets_total: data.ticketsTotal, capacity: data.ticketsTotal } as never)
      .eq("id", data.eventId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Host: change an attendee's ticket status (no money movement here — use refund fn)
export const hostSetTicketStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; status: "pending" | "confirmed" | "checked_in" | "cancelled"; note?: string }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.ticketId)) throw new Error("Invalid ticketId");
    if (!["pending", "confirmed", "checked_in", "cancelled"].includes(d.status)) throw new Error("Invalid status");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const t = await assertCanManageTicket(context.userId, data.ticketId);
    const patch: Record<string, unknown> = { status: data.status };
    if (data.status === "confirmed") patch.confirmed_at = new Date().toISOString();
    if (data.status === "checked_in") patch.checked_in_at = new Date().toISOString();
    if (data.note) patch.notes = data.note;
    const { error } = await supabaseAdmin
      .from("event_tickets").update(patch as never).eq("id", data.ticketId);
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("notifications").insert({
      user_id: t.user_id,
      title: "Ticket updated",
      message: `Your ticket status is now ${data.status.replace("_", " ")}.`,
      type: data.status === "cancelled" ? "warning" : "info",
      event_id: t.event_id,
    } as never);
    return { ok: true };
  });

