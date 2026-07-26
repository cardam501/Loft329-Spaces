import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import {
  Bell,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Users,
  MessageCircle,
  CreditCard,
  Zap,
  ClipboardList,
  Shield,
  Lock,
  UserPlus,
  Plus,
  Clock,
  MapPin,
  CheckCircle2,
  Loader2,
  AlertCircle,
  X,
  RefreshCw,
  LogOut,
} from "lucide-react";
import { toast } from "sonner";
import { EventsTab } from "@/components/events/EventsTab";
import { BookingAvailability } from "@/components/booking/BookingAvailability";
import { MyBookingsTab } from "@/components/booking/MyBookingsTab";

import { UpgradeTab } from "@/components/upgrade/UpgradeTab";
import { MembersTab } from "@/components/members/MembersTab";
import { CommunicationTab } from "@/components/chat/CommunicationTab";


import { NotificationsTab } from "@/components/notifications/NotificationsTab";
import { PaymentsTab } from "@/components/payments/PaymentsTab";
import { BookingPaymentTimeline } from "@/components/payments/BookingPaymentTimeline";
import { AdminTab } from "@/components/admin/AdminTab";
import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";
import { ApplicationsTab } from "@/components/applications/ApplicationsTab";
import { PhilanthropicStatusCard } from "@/components/dashboard/PhilanthropicStatusCard";
import { verifyAndActivateCheckout, verifyBookingPayment, reconcileMyPendingBookings } from "@/utils/payments.functions";
import { useModuleEnabled } from "@/hooks/use-module-enabled";
import { useCustomPermissions } from "@/hooks/use-custom-permissions";


export const Route = createFileRoute("/dashboard")({
  validateSearch: (s: Record<string, unknown>): { tab?: string; pay_booking?: string; member?: string } => ({
    tab: typeof s.tab === "string" ? s.tab : undefined,
    pay_booking: typeof s.pay_booking === "string" ? s.pay_booking : undefined,
    member: typeof s.member === "string" ? s.member : undefined,
  }),
  component: Dashboard,
});



type Space = { id: string; name: string; capacity: number; color: string | null; is_bookable?: boolean };
type Booking = {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  space_id: string;
  status: string;
  is_event?: boolean | null;
  privacy_mode?: string | null;
  payment_status?: string | null;
};

const PAYMENT_STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  completed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  failed: "bg-destructive/15 text-destructive border-destructive/30",
  refunded: "bg-muted text-muted-foreground border-border",
};
const PAYMENT_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  completed: "Paid",
  failed: "Failed",
  refunded: "Refunded",
};
function PaymentStatusBadge({ status }: { status?: string | null }) {
  const s = status ?? "pending";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${PAYMENT_STATUS_STYLES[s] ?? PAYMENT_STATUS_STYLES.pending}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {PAYMENT_STATUS_LABEL[s] ?? s}
    </span>
  );
}

const SPACE_DOTS: Record<string, string> = {
  "office-a": "bg-blue-500",
  "office-b": "bg-violet-500",
  "studio-a": "bg-orange-500",
  "studio-b": "bg-emerald-500",
};


const TABS = [
  { id: "calendar", label: "Calendar", icon: CalendarIcon },
  { id: "my-bookings", label: "My Bookings", icon: ClipboardList },
  { id: "events", label: "Events", icon: Users },
  { id: "chat", label: "Communication", icon: MessageCircle },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "upgrade", label: "Upgrade", icon: Zap },
  { id: "members", label: "Members", icon: Users },
  { id: "applications", label: "Applications", icon: ClipboardList },
  { id: "admin", label: "Admin Panel", icon: Shield },
];

const PAID_ROLES = ["philanthropic", "entrepreneur", "pianist", "member"];
const CHECKOUT_ACTIVATION_ROLES = ["philanthropic", "entrepreneur", "pianist"];

function readCheckoutState() {
  if (typeof window === "undefined") {
    return {
      sessionId: null as string | null,
      params: null as URLSearchParams | null,
      interactive: false,
    };
  }

  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("session_id");
  const checkout = params.get("checkout");

  if (checkout === "success" && sessionId && sessionId !== "{CHECKOUT_SESSION_ID}") {
    return { sessionId, params, interactive: true };
  }

  // Fallback: a session id may have been stashed when we opened the embedded
  // checkout. Treat this as NON-interactive — silently verify in the
  // background and only surface UI if Stripe confirms payment actually
  // succeeded. If the user abandoned checkout, we just clear the stash.
  const storedSessionId = sessionStorage.getItem("membershipCheckoutSessionId");
  if (storedSessionId) {
    return { sessionId: storedSessionId, params, interactive: false };
  }

  return { sessionId: null, params, interactive: false };
}

function Dashboard() {
  const { user, loading, role } = useAuth();
  const { tenant, activeSlug, isImpersonating } = useTenant();
  const nav = useNavigate();

  // Role-based landing: send admins/platform admins to their consoles —
  // UNLESS they are actively impersonating a business, in which case they
  // should see that business's admin dashboard.
  useEffect(() => {
    if (loading || !user || !role) return;
    if (isImpersonating) return;
    const tenantSearch = activeSlug ? ({ tenant: activeSlug } as never) : (undefined as never);
    if (role === "platform_admin" || role === "super_admin") {
      nav({ to: "/platform", search: tenantSearch, replace: true });
    }
  }, [loading, user, role, activeSlug, nav, isImpersonating]);

  const [profile, setProfile] = useState<{ first_name: string; last_name: string } | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [date, setDate] = useState<Date>(new Date());
  const search = Route.useSearch();
  const [activeTab, setActiveTab] = useState(search.tab ?? "calendar");

  // Hide tabs whose backing module is disabled for this business.
  const bookingsOn = useModuleEnabled("bookings");
  const eventsOn = useModuleEnabled("events");
  const staffOn = useModuleEnabled("staff");
  const calendarOn = useModuleEnabled("calendar");
  const messagingOn = useModuleEnabled("messaging");
  const liveChatOn = useModuleEnabled("live_chat");
  const notificationsOn = useModuleEnabled("notifications");
  // Custom role permissions — layered on top of module licensing. Owners/admins
  // bypass these checks; users assigned a custom role only see what their
  // permission matrix allows.
  const customPerms = useCustomPermissions();
  const hasCustomRole = !isAdmin && !!customPerms.role;
  const canView = (mod: Parameters<typeof customPerms.can>[0]) =>
    isAdmin || !customPerms.role || customPerms.can(mod, "view");
  const anyCustomPerm = hasCustomRole && Object.values(customPerms.permissions).some(
    (lvl) => lvl && lvl !== "none",
  );
  const visibleTabs = TABS.filter((t) => {
    // Native admins keep the members/applications/admin trio; custom-role users
    // get them only when their permission matrix explicitly allows.
    if (t.id === "members") return isAdmin ? true : canView("members");
    if (t.id === "applications") return isAdmin ? true : canView("applications");
    if (t.id === "admin") return isAdmin || anyCustomPerm;
    if (t.id === "calendar") return calendarOn || bookingsOn || eventsOn || staffOn;
    if (t.id === "my-bookings") return bookingsOn && canView("bookings");
    if (t.id === "events") return eventsOn && canView("events");
    if (t.id === "chat") {
      if (!(messagingOn || liveChatOn)) return false;
      return isAdmin || !customPerms.role
        || customPerms.can("messaging", "view")
        || customPerms.can("live_chat", "view");
    }
    if (t.id === "notifications") return notificationsOn && canView("notifications");
    return true;
  });

  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (search.tab) setActiveTab(search.tab); }, [search.tab]);
  const [spaceFilter, setSpaceFilter] = useState<string>("all");
  const [refreshKey, setRefreshKey] = useState(0);
  const [awaitingPayments, setAwaitingPayments] = useState<
    { id: string; title: string; owed: number }[]
  >([]);
  const [checkingPayment, setCheckingPayment] = useState(false);

  const [activation, setActivation] = useState<
    | { stage: "verifying" | "activating" | "synced" | "error"; message?: string; role?: string }
    | null
  >(null);
  const verifyCheckout = useServerFn(verifyAndActivateCheckout);
  const verifyBookingCheckout = useServerFn(verifyBookingPayment);
  const reconcileBookings = useServerFn(reconcileMyPendingBookings);

  // When a super_admin / platform_admin impersonates a business, elevate
  // their session inside that tenant to full Business Admin.
  const adminFromRoles = useCallback(
    (list: string[]) =>
      list.includes("admin")
      || list.includes("platform_admin")
      || list.includes("super_admin")
      || isImpersonating,
    [isImpersonating],
  );

  const applyRoleList = useCallback((list: string[]) => {
    setRoles(list);
    setIsAdmin(adminFromRoles(list));
    setRefreshKey((k) => k + 1);
    return list;
  }, [adminFromRoles]);

  const mergePaidRoleIntoState = useCallback((role: string) => {
    setRoles((current) => {
      const next = Array.from(
        new Set([
          ...current.filter((item) => item === "admin" || !PAID_ROLES.includes(item)),
          role,
        ]),
      );
      setIsAdmin(adminFromRoles(next));
      return next;
    });
    setRefreshKey((k) => k + 1);
  }, [adminFromRoles]);

  // Keep isAdmin in sync when impersonation toggles without re-fetching roles.
  useEffect(() => {
    setIsAdmin((prev) => {
      const elevated = isImpersonating || roles.includes("platform_admin") || roles.includes("super_admin") || roles.includes("admin");
      return elevated !== prev ? elevated : prev;
    });
  }, [isImpersonating, roles]);

  const tenantId = tenant.business_id;

  const refreshBookings = useCallback(() => {
    const start = new Date(date.getFullYear(), date.getMonth(), 1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    end.setHours(0, 0, 0, 0);

    supabase
      .from("bookings")
      .select("id,title,start_time,end_time,space_id,status,is_event,privacy_mode,payment_status")
      .eq("business_id", tenantId)
      .gte("start_time", start.toISOString())
      .lt("start_time", end.toISOString())
      .in("status", ["confirmed", "pending", "awaiting_payment"])
      .then(({ data }) => setBookings((data as Booking[]) ?? []));
  }, [date, tenantId]);


  const refreshAwaitingPayments = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("bookings")
      .select("id,title,total_amount,overage_charge,status,payment_status")
      .eq("user_id", user.id)
      .eq("status", "awaiting_payment")
      .eq("payment_status", "pending");
    const rows = ((data as { id: string; title: string; total_amount: number | null; overage_charge: number | null }[]) ?? [])
      .map((b) => ({ id: b.id, title: b.title, owed: Number(b.total_amount ?? 0) + Number(b.overage_charge ?? 0) }))
      .filter((b) => b.owed > 0);
    setAwaitingPayments(rows);
    return rows;
  }, [user]);

  const bookingPaymentSyncRef = useRef<Set<string>>(new Set());

  const pollAwaitingPaymentClearance = useCallback(async (bookingId?: string) => {
    if (!bookingId || bookingPaymentSyncRef.current.has(bookingId)) return;
    bookingPaymentSyncRef.current.add(bookingId);
    try {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const rows = (await refreshAwaitingPayments()) ?? [];
        if (!rows.some((row) => row.id === bookingId)) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    } finally {
      bookingPaymentSyncRef.current.delete(bookingId);
    }
  }, [refreshAwaitingPayments]);


  const refreshProfile = () => {
    if (!user) return;
    supabase.from("profiles").select("first_name,last_name").eq("id", user.id).maybeSingle()
      .then(({ data }) => setProfile(data as never));
  };

  const refreshRoles = useCallback(async () => {
    if (!user) return [] as string[];
    const { data } = await supabase.from("app_roles").select("role").eq("user_id", user.id);
    return applyRoleList((data ?? []).map((r) => r.role as string));
  }, [applyRoleList, user]);

  useEffect(() => {
    if (!user) return;
    refreshProfile();
    void refreshRoles();
    void refreshAwaitingPayments();
    supabase.from("spaces").select("id,name,capacity,color,is_bookable").eq("business_id", tenantId).order("display_order")
      .then(({ data }) => setSpaces((data as (Space & { is_bookable?: boolean })[]) ?? []));


    refreshBookings();

    // Realtime: re-fetch roles/profile/membership whenever any access-related
    // record for this user changes, so badges, tab visibility, hours widget,
    // and other access-gated UI refresh together.
    const bump = () => setRefreshKey((k) => k + 1);
    const channel = supabase
      .channel(`dash_access_${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "app_roles", filter: `user_id=eq.${user.id}` },
        () => void refreshRoles(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "members", filter: `user_id=eq.${user.id}` },
        () => bump(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bookings", filter: `user_id=eq.${user.id}` },
        () => { refreshBookings(); void refreshAwaitingPayments(); },
      )

      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles", filter: `id=eq.${user.id}` },
        () => { refreshProfile(); bump(); },
      )
      .subscribe();

    const onFocus = () => {
      void refreshRoles();
      refreshProfile();
      refreshBookings();
      void refreshAwaitingPayments();
    };
    window.addEventListener("focus", onFocus);

    const onBookingPaid = (event: Event) => {
      const bookingId = (event as CustomEvent<{ bookingId?: string }>).detail?.bookingId;
      refreshBookings();
      setRefreshKey((k) => k + 1);
      if (bookingId) {
        void pollAwaitingPaymentClearance(bookingId);
      } else {
        void refreshAwaitingPayments();
      }
    };
    window.addEventListener("booking-paid", onBookingPaid);

    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("booking-paid", onBookingPaid);
      void supabase.removeChannel(channel);
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, pollAwaitingPaymentClearance, refreshAwaitingPayments, refreshBookings, refreshRoles]);

  // If the active tab becomes inaccessible (e.g. admin role removed), fall back to calendar.
  useEffect(() => {
    if (!isAdmin && ["members", "applications", "admin"].includes(activeTab)) {
      setActiveTab("calendar");
    }
  }, [isAdmin, activeTab]);

  // After Stripe redirects back with ?checkout=success, verify the payment
  // server-side. We only show the "activating your membership…" UI AFTER
  // Stripe confirms the session was actually paid — never before.
  const runCheckoutActivation = useCallback(
    (sessionId: string, interactive: boolean) => {
      let cancelled = false;
      const startedAt = Date.now();
      const HARD_TIMEOUT_MS = 45_000;

      const markSynced = (role: string) => {
        sessionStorage.removeItem("membershipCheckoutSessionId");
        mergePaidRoleIntoState(role);
        setActivation({ stage: "synced", role, message: "Membership activated!" });
        toast.success("Membership activated!");
        setTimeout(() => {
          if (cancelled) return;
          window.location.replace("/dashboard");
        }, 1200);
      };

      const finishAsNotPaid = () => {
        sessionStorage.removeItem("membershipCheckoutSessionId");
        if (interactive) {
          setActivation({
            stage: "error",
            message:
              "We couldn't confirm a completed payment for this checkout. If you completed payment, tap Retry — otherwise you can start a new checkout.",
          });
        } else {
          // Silent — never shown to the user
          setActivation(null);
        }
      };

      const finishAsError = (message: string) => {
        sessionStorage.removeItem("membershipCheckoutSessionId");
        if (interactive) {
          setActivation({ stage: "error", message });
        } else {
          setActivation(null);
        }
      };

      const pollRolesAfterPaid = async () => {
        // Payment is verified — now just wait for role sync to land.
        let attempts = 0;
        while (!cancelled && attempts < 20) {
          attempts += 1;
          if (Date.now() - startedAt > HARD_TIMEOUT_MS) break;
          try {
            const list = await refreshRoles();
            const activatedRole = list.find((r) => CHECKOUT_ACTIVATION_ROLES.includes(r));
            if (activatedRole) {
              markSynced(activatedRole);
              return;
            }
          } catch (e) {
            console.error("[checkout] refreshRoles failed", e);
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
        if (!cancelled) {
          finishAsError(
            "Payment confirmed, but we're still syncing your membership role. Refresh in a moment — it usually finishes within a minute.",
          );
        }
      };

      (async () => {
        try {
          const { getStripeEnvironment } = await import("@/lib/stripe");
          const environment = getStripeEnvironment();

          // Verify with Stripe BEFORE showing any "activating" UI. Retry only
          // when the session reports "complete" but isn't paid yet (webhook
          // race). If Stripe says the session is still "open" or "expired",
          // the user hasn't paid — stop immediately, no UI noise.
          for (let i = 0; i < 8 && !cancelled; i++) {
            if (Date.now() - startedAt > HARD_TIMEOUT_MS) break;
            try {
              const result = await verifyCheckout({
                data: { sessionId, environment },
              });
              console.log("[checkout] verify result", result);

              if (result?.activated && result.role) {
                if (interactive) toast.success("Payment received — activating your membership…");
                markSynced(result.role);
                return;
              }

              const reason = (result as { reason?: string; status?: string } | null)?.reason;
              const status = (result as { status?: string } | null)?.status;

              if (reason === "not_paid") {
                // Only keep polling if Stripe says the session is complete
                // (payment captured, awaiting our backend). Otherwise the
                // user didn't pay — stop now.
                if (status !== "complete") {
                  finishAsNotPaid();
                  return;
                }
                // Paid — show the activating UI and keep waiting for role sync.
                if (interactive && !cancelled) {
                  toast.success("Payment received — activating your membership…");
                  setActivation({ stage: "activating", message: "Syncing your role…" });
                }
                await pollRolesAfterPaid();
                return;
              }

              if (reason === "no_role_mapping") {
                if (interactive) toast.success("Payment received — activating your membership…");
                await pollRolesAfterPaid();
                return;
              }

              // Unknown terminal reason — stop.
              if (reason) {
                finishAsError("We couldn't activate your membership automatically. Please contact support.");
                return;
              }
            } catch (e) {
              console.error("verifyAndActivateCheckout failed", e);
              // Transient — retry below.
            }
            await new Promise((r) => setTimeout(r, 1500 + i * 250));
          }

          if (cancelled) return;
          finishAsNotPaid();
        } catch (e) {
          console.error("[checkout] activation failed", e);
          finishAsError("Something went wrong while activating your membership. Please try again.");
        }
      })();

      return () => {
        cancelled = true;
      };
    },
    [mergePaidRoleIntoState, refreshRoles, verifyCheckout],
  );

  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    if (typeof window === "undefined") return;
    const { sessionId, params, interactive } = readCheckoutState();
    if (!sessionId || !params) return;

    setPendingSessionId(sessionId);

    // After a Stripe redirect the local Supabase token may be slightly stale
    // (role/claims just changed server-side). Force a silent refresh so any
    // subsequent server-fn call carries an up-to-date bearer. Never sign the
    // user out if the refresh fails — surface a toast and keep going.
    void supabase.auth
      .refreshSession()
      .catch((err) => {
        console.warn("[checkout] refreshSession failed (non-fatal)", err);
        if (interactive) {
          toast.message("We couldn't refresh your session, but your payment is being verified.");
        }
      });

    const cleanup = runCheckoutActivation(sessionId, interactive);

    if (params.get("checkout") === "success") {
      params.delete("checkout");
      params.delete("session_id");
      const qs = params.toString();
      window.history.replaceState({}, "", `/dashboard${qs ? `?${qs}` : ""}`);
    }

    return cleanup;
  }, [runCheckoutActivation, user]);

  const retryActivation = useCallback(() => {
    if (!pendingSessionId) return;
    sessionStorage.setItem("membershipCheckoutSessionId", pendingSessionId);
    runCheckoutActivation(pendingSessionId, true);
  }, [pendingSessionId, runCheckoutActivation]);


  useEffect(() => {
    refreshBookings();
  }, [refreshBookings]);

  // After Stripe redirects back from a booking payment with
  // ?booking_payment=success, switch to the Payments tab, clean the URL,
  // and poll bookings until the webhook flips payment_status to "completed"
  // so Order History and the calendar status badges update immediately.

  useEffect(() => {
    if (!user) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("booking_payment") !== "success") return;
    const sessionId = params.get("session_id");

    toast.success("Payment received — finalizing your booking…");
    setActiveTab("payments");
    params.delete("booking_payment");
    params.delete("session_id");
    const qs = params.toString();
    window.history.replaceState({}, "", `/dashboard${qs ? `?${qs}` : ""}`);

    let cancelled = false;
    let attempts = 0;
      const tick = async () => {
      if (cancelled) return;
      attempts += 1;
      const { getStripeEnvironment } = await import("@/lib/stripe");
      const env = getStripeEnvironment();
      if (sessionId && attempts <= 6) {
        try {
          const result = await verifyBookingCheckout({
            data: { sessionId, environment: env },
          });
          if (result?.synced) {
            refreshBookings();
            void refreshAwaitingPayments();
            setRefreshKey((k) => k + 1);
            window.dispatchEvent(
              new CustomEvent("booking-paid", { detail: { bookingId: result.bookingId } }),
            );
            return;
          }
        } catch (error) {
          console.error("verifyBookingPayment failed", error);
        }
      }
      // Fallback: server-side reconcile (Stripe PaymentIntent search by booking_id)
      try {
        const recon = await reconcileBookings({ data: { environment: env } });
        if (recon?.reconciled && recon.reconciled > 0) {
          refreshBookings();
          void refreshAwaitingPayments();
          setRefreshKey((k) => k + 1);
          window.dispatchEvent(new CustomEvent("booking-paid"));
          return;
        }
      } catch (err) {
        console.error("reconcileMyPendingBookings (poll) failed", err);
      }
      refreshBookings();
      setRefreshKey((k) => k + 1);
      if (attempts >= 12) return;
      setTimeout(tick, 1500);
    };
    void tick();
    return () => { cancelled = true; };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshBookings, user, verifyBookingCheckout]);

  // Safety-net reconciliation: when the user lands on the dashboard, ask the
  // server to check Stripe for any awaiting_payment bookings that were paid
  // but never made it through the redirect/webhook path. This catches the
  // case where a member completed payment then closed the Stripe window.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const { getStripeEnvironment } = await import("@/lib/stripe");
        const result = await reconcileBookings({
          data: { environment: getStripeEnvironment() },
        });
        if (cancelled) return;
        if (result?.reconciled && result.reconciled > 0) {
          toast.success(
            result.reconciled === 1
              ? "Found a completed payment — your booking is now confirmed."
              : `Found ${result.reconciled} completed payments — your bookings are now confirmed.`,
          );
          refreshBookings();
          setRefreshKey((k) => k + 1);
        }
      } catch (err) {
        console.error("reconcileMyPendingBookings failed", err);
      }
    })();
    return () => { cancelled = true; };
  }, [user, reconcileBookings, refreshBookings]);


  // Hide non-bookable spaces (e.g. Office B) from non-admin users in the dashboard view.
  const userVisibleSpaces = useMemo(
    () => (isAdmin ? spaces : spaces.filter((s) => s.is_bookable !== false)),
    [spaces, isAdmin],
  );


  const initial = (profile?.first_name?.[0] ?? user?.email?.[0] ?? "L").toUpperCase();
  const fullName = profile ? `${profile.first_name} ${profile.last_name}`.trim() : user?.email ?? "";

  if (loading) return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Loading…</div>;
  if (!user) {
    // Don't bounce away while we're in the middle of confirming a Stripe
    // checkout — the session is being refreshed and will reappear shortly.
    const hasPendingCheckout =
      typeof window !== "undefined"
      && (new URLSearchParams(window.location.search).get("checkout") === "success"
        || !!sessionStorage.getItem("membershipCheckoutSessionId"));
    if (hasPendingCheckout) {
      return (
        <div className="min-h-screen flex items-center justify-center text-muted-foreground">
          Finalizing your payment…
        </div>
      );
    }
    if (typeof window !== "undefined") {
      window.location.replace("/");
    }
    return null;
  }

  const signOut = async () => {
    await supabase.auth.signOut();
    toast.success("Signed out");
    window.location.replace("/");
  };

  const handleCheckPayment = useCallback(async () => {
    if (!user || checkingPayment) return;
    setCheckingPayment(true);
    try {
      const { getStripeEnvironment } = await import("@/lib/stripe");
      const result = await reconcileBookings({
        data: { environment: getStripeEnvironment() },
      });
      if (result?.reconciled && result.reconciled > 0) {
        toast.success(
          result.reconciled === 1
            ? "Found a completed payment — your booking is now confirmed."
            : `Found ${result.reconciled} completed payments — your bookings are now confirmed.`,
        );
        refreshBookings();
        void refreshAwaitingPayments();
        setRefreshKey((k) => k + 1);
      } else if (result && "error" in result && result.error) {
        console.error("handleCheckPayment server error:", result.error);
        toast.error(`Could not check payments: ${result.error}`);
      } else {
        toast.info("No pending payments found.");
      }
    } catch (err) {
      console.error("handleCheckPayment failed", err);
      const message = err instanceof Error ? err.message : String(err);
      toast.error(`Something went wrong while checking payments: ${message}`);
    } finally {
      setCheckingPayment(false);
    }
  }, [user, checkingPayment, reconcileBookings, refreshBookings, refreshAwaitingPayments]);

  const businessLogo = tenant.branding.logo_url?.trim() || null;
  const businessBanner = tenant.branding.banner_url?.trim() || null;

  return (
    <div className="min-h-screen" style={{ background: "var(--business-bg)" }}>
      {/* Top header — renders the tenant banner as a hero backdrop when set */}
      <header
        className="relative px-3 sm:px-6 md:px-10 py-4 sm:py-5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:gap-4 overflow-hidden"
        style={
          businessBanner
            ? {
                backgroundImage: `linear-gradient(to bottom, color-mix(in srgb, var(--business-bg) 55%, transparent), var(--business-bg)), url("${businessBanner}")`,
                backgroundSize: "cover",
                backgroundPosition: "center",
                backgroundRepeat: "no-repeat",
              }
            : undefined
        }
      >
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          {businessLogo ? (
            <img
              src={businessLogo}
              alt={`${tenant.name} logo`}
              className="h-10 w-10 sm:h-12 sm:w-12 shrink-0 rounded-2xl object-cover border border-white/60 shadow-sm"
              onError={(event) => {
                event.currentTarget.style.display = "none";
              }}
            />
          ) : (
            <div
              className="h-10 w-10 sm:h-12 sm:w-12 shrink-0 rounded-2xl flex items-center justify-center text-[var(--business-primary-foreground)] font-bold text-base sm:text-lg"
              style={{ background: "linear-gradient(135deg, var(--business-primary), var(--business-secondary))" }}
            >
              {initial}
            </div>
          )}
          <div className="min-w-0">
            <div className="font-bold text-lg sm:text-xl leading-tight truncate" style={{ color: "var(--business-text-main)" }}>{tenant.name}</div>
          </div>



        </div>
        <div className="flex items-center gap-1 sm:gap-3 justify-end">
          <button className="relative p-2 rounded-full hover:bg-white/40 shrink-0">
            <Bell className="h-5 w-5 text-muted-foreground" />
          </button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleCheckPayment}
            disabled={checkingPayment}
            aria-label="Check my payment"
            className="gap-2 text-muted-foreground hover:text-foreground px-2 sm:px-3 shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${checkingPayment ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">Check my payment</span>
          </Button>
          <div className="flex items-center gap-2 shrink-0">
            <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-full bg-muted flex items-center justify-center text-sm font-semibold">{initial}</div>
            <div className="text-sm font-medium hidden lg:block max-w-[160px] truncate">{fullName || user.email}</div>
            {(() => {
              if (isAdmin) return <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100 border-0 text-[10px]">Admin</Badge>;
              if (roles.includes("pianist")) return <Badge className="bg-rose-100 text-rose-700 hover:bg-rose-100 border-0 text-[10px]">Pianist</Badge>;
              if (roles.includes("entrepreneur")) return <Badge className="bg-amber-100 text-amber-700 hover:bg-amber-100 border-0 text-[10px]">Entrepreneur</Badge>;
              if (roles.includes("philanthropic")) return <Badge className="bg-sky-100 text-sky-700 hover:bg-sky-100 border-0 text-[10px]">Philanthropic</Badge>;
              if (roles.includes("non_member")) return <Badge className="bg-gray-100 text-gray-700 hover:bg-gray-100 border-0 text-[10px]">Non-Member</Badge>;
              if (roles.includes("member")) return <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100 border-0 text-[10px]">Member</Badge>;
              return null;
            })()}
          </div>
          <button onClick={signOut} aria-label="Sign Out" className="text-sm text-muted-foreground hover:text-foreground shrink-0 p-2">
            <LogOut className="h-4 w-4 sm:hidden" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main card */}
      <div className="px-4 md:px-8 pb-10">
        {activation && <ActivationBanner state={activation} onDismiss={() => setActivation(null)} onRetry={pendingSessionId ? retryActivation : undefined} />}
        {awaitingPayments.length > 0 && activeTab !== "payments" && (
          <div className="mb-4 rounded-2xl border-2 border-amber-400 bg-gradient-to-r from-amber-50 to-orange-50 shadow-sm overflow-hidden">
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <div className="flex items-start gap-3 min-w-0">
                <div className="h-10 w-10 rounded-full bg-amber-500/20 flex items-center justify-center shrink-0">
                  <CreditCard className="h-5 w-5 text-amber-700" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-amber-900">
                    Your booking is approved — payment required to confirm
                  </div>
                  <div className="text-xs text-amber-800/90 mt-0.5 truncate">
                    {awaitingPayments.length === 1
                      ? `"${awaitingPayments[0].title}" · $${awaitingPayments[0].owed.toFixed(2)} due`
                      : `${awaitingPayments.length} bookings awaiting payment · $${awaitingPayments.reduce((s, b) => s + b.owed, 0).toFixed(2)} total`}
                  </div>
                </div>
              </div>
              <Button
                size="lg"
                onClick={() => {
                  setActiveTab("payments");
                  if (awaitingPayments.length === 1) {
                    const id = awaitingPayments[0].id;
                    const params = new URLSearchParams(window.location.search);
                    params.set("tab", "payments");
                    params.set("pay_booking", id);
                    window.history.replaceState({}, "", `/dashboard?${params.toString()}`);
                  }
                }}
                className="bg-amber-600 hover:bg-amber-700 text-white font-semibold shadow-md shrink-0"
              >
                <CreditCard className="h-4 w-4 mr-2" />
                Complete Payment
              </Button>
            </div>
          </div>
        )}

        <div className="bg-white/80 backdrop-blur rounded-2xl shadow-sm border border-border/50 overflow-hidden">
          {/* Tabs */}
          <div className="relative border-b border-border/60">
            <div
              ref={tabsScrollRef}
              className="flex items-center gap-1 px-4 md:px-6 pt-3 overflow-x-auto overscroll-x-contain scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pr-10 md:pr-4 [touch-action:pan-x_pan-y]"
            >
              {visibleTabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setActiveTab(t.id)}
                    className={`flex items-center gap-2 px-3 py-3 text-sm whitespace-nowrap border-b-2 transition-colors shrink-0 ${
                      active ? "border-orange-500 text-orange-600 font-medium" : "border-transparent text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {t.label}
                  </button>
                );
              })}
            </div>
            {/* Right-edge tap-to-scroll button */}
            <button
              type="button"
              aria-label="Scroll tabs right"
              onClick={() => tabsScrollRef.current?.scrollBy({ left: 160, behavior: "smooth" })}
              className="md:hidden absolute right-0 top-0 bottom-0 w-12 flex items-center justify-end pr-1 bg-gradient-to-l from-white via-white/90 to-transparent"
            >
              <ChevronRight className="h-4 w-4 text-orange-500 animate-pulse" />
            </button>
          </div>

          {activeTab === "calendar" ? (
            <>
              {!isAdmin && (
                <PhilanthropicStatusCard
                  userEmail={user.email ?? ""}
                  roles={roles}
                  refreshKey={refreshKey}
                  activationStage={activation?.stage ?? null}
                />
              )}
              <HoursWidget userId={user.id} refreshKey={refreshKey} />
              <DashboardCalendar
                spaces={userVisibleSpaces}
                spaceFilter={spaceFilter}
                setSpaceFilter={setSpaceFilter}
                businessId={tenantId}
              />
            </>
          ) : activeTab === "my-bookings" ? (
            <MyBookingsTab userId={user.id} refreshKey={refreshKey} />
          ) : activeTab === "events" ? (
            <EventsTab isAdmin={isAdmin} userId={user.id} />

          ) : activeTab === "upgrade" ? (
            <UpgradeTab />
          ) : activeTab === "members" ? (
            <MembersTab />
          ) : activeTab === "chat" ? (
            <CommunicationTab
              userId={user.id}
              userName={fullName || user.email || "Member"}
              isAdmin={isAdmin}
              messagingOn={messagingOn}
              liveChatOn={liveChatOn}
            />

          ) : activeTab === "notifications" ? (
            <NotificationsTab userId={user.id} />
          ) : activeTab === "payments" ? (
            <PaymentsTab userId={user.id} refreshKey={refreshKey} />
          ) : activeTab === "admin" && isAdmin ? (
            <BusinessStatusGuard><AdminTab /></BusinessStatusGuard>
          ) : activeTab === "applications" && isAdmin ? (
            <ApplicationsTab isAdmin={isAdmin} />
          ) : (
            <PlaceholderTab label={TABS.find((t) => t.id === activeTab)?.label ?? ""} />
          )}
        </div>
      </div>
    </div>
  );
}

function CalendarView({
  date, setDate, spaces, spaceFilter, setSpaceFilter, allSpaces, bookings, roles, isAdmin,
}: {
  date: Date;
  setDate: (d: Date) => void;
  spaces: Space[];
  spaceFilter: string;
  setSpaceFilter: (v: string) => void;
  allSpaces: Space[];
  bookings: Booking[];
  roles: string[];
  isAdmin: boolean;
}) {
  const isPianist = roles.includes("pianist") && !isAdmin;
  const defaultSpace = isPianist ? "office-b" : (spaceFilter !== "all" ? spaceFilter : undefined);
  const [openBooking, setOpenBooking] = useState<Booking | null>(null);
  const year = date.getFullYear();
  const month = date.getMonth();
  const monthLabel = date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const shiftMonth = (delta: number) => setDate(new Date(year, month + delta, 1));
  const spaceNameById = useMemo(
    () => Object.fromEntries(allSpaces.map((space) => [space.id, space.name])),
    [allSpaces],
  );

  const formatTime = (value: string) =>
    new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });

  // Build the 6-week grid (Sun-start)
  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(firstOfMonth);
  gridStart.setDate(1 - firstOfMonth.getDay());
  const days: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    days.push(d);
  }

  const bookingsByDay = useMemo(() => {
    const map: Record<string, Booking[]> = {};
    for (const b of bookings) {
      if (spaceFilter !== "all" && b.space_id !== spaceFilter) continue;
      const d = new Date(b.start_time);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      (map[key] ||= []).push(b);
    }
    for (const k in map) {
      map[k].sort((a, b) => a.start_time.localeCompare(b.start_time));
    }
    return map;
  }, [bookings, spaceFilter]);

  const today = new Date();
  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  return (
    <div className="p-4 md:p-6">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2">
          <button onClick={() => shiftMonth(-1)} className="p-2 rounded-md hover:bg-muted"><ChevronLeft className="h-4 w-4" /></button>
          <div className="flex items-center gap-2 text-sm font-medium">
            <CalendarIcon className="h-4 w-4 text-muted-foreground" />
            {monthLabel}
          </div>
          <button onClick={() => shiftMonth(1)} className="p-2 rounded-md hover:bg-muted"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={spaceFilter}
            onChange={(e) => setSpaceFilter(e.target.value)}
            className="text-sm border border-border rounded-md px-3 py-1.5 bg-white"
          >
            <option value="all">All Spaces</option>
            {allSpaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button onClick={() => setDate(new Date())} className="text-sm text-emerald-600 hover:text-emerald-700 font-medium">Today</button>
        </div>
      </div>

      <div className="border border-border/60 rounded-lg overflow-hidden">
        <div className="grid grid-cols-7 bg-muted/40">
          {weekdays.map((w) => (
            <div key={w} className="text-xs font-medium text-muted-foreground p-2 text-center border-r border-border/60 last:border-r-0">{w}</div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d, i) => {
            const inMonth = d.getMonth() === month;
            const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
            const dayBookings = bookingsByDay[key] ?? [];
            const isToday = isSameDay(d, today);
            const isoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            const isPast = d < new Date(today.getFullYear(), today.getMonth(), today.getDate());
            return (
              <div
                key={i}
                className={`group relative min-h-[110px] border-r border-b border-border/60 last:border-r-0 p-1.5 flex flex-col gap-1 ${
                  inMonth ? "bg-white" : "bg-muted/20"
                } ${i % 7 === 6 ? "border-r-0" : ""}`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs font-medium inline-flex items-center justify-center h-6 min-w-6 px-1 rounded-full ${
                      isToday
                        ? "bg-orange-500 text-white"
                        : inMonth
                          ? "text-foreground"
                          : "text-muted-foreground"
                    }`}
                  >
                    {d.getDate()}
                  </span>
                  {!isPast && (
                    <Link
                      to="/booking"
                      search={{ date: isoDate, space: defaultSpace }}
                      className="inline-flex items-center gap-0.5 text-[10px] text-emerald-600 hover:text-emerald-700 opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Book this day"
                    >
                      <Plus className="h-3 w-3" />
                      Book
                    </Link>
                  )}
                </div>
                <div className="flex flex-col gap-0.5 overflow-hidden">
                  {dayBookings.slice(0, 3).map((b) => {
                    const spaceName = spaceNameById[b.space_id] ?? b.space_id;
                    const label = `${spaceName} — ${b.title || "Booking"} (${formatTime(b.start_time)}–${formatTime(b.end_time)})`;

                    return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setOpenBooking(b)}
                      className="w-full text-[10px] leading-tight px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-start gap-1 text-left hover:bg-emerald-100 transition-colors"
                      title={label}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${SPACE_DOTS[b.space_id] ?? "bg-gray-400"}`} />
                      <span className="line-clamp-3 break-words">{label}</span>
                    </button>
                    );
                  })}
                  {dayBookings.length > 3 && (
                    <div className="text-[10px] text-muted-foreground px-1.5">+{dayBookings.length - 3} more</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-6 mt-5 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" />Private Booking</div>
        <div className="flex items-center gap-1.5"><Users className="h-3.5 w-3.5" />Public Event</div>
        <div className="flex items-center gap-1.5"><UserPlus className="h-3.5 w-3.5" />Collaborative Session</div>
        <div className="flex items-center gap-1.5"><Plus className="h-3.5 w-3.5" />Available Slot</div>
      </div>

      <Dialog open={!!openBooking} onOpenChange={(open) => !open && setOpenBooking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{openBooking?.title || "Booking"}</DialogTitle>
            <DialogDescription>
              Booking details for the selected calendar item.
            </DialogDescription>
          </DialogHeader>

          {openBooking && (
            <div className="space-y-3 text-sm">
              <div className="flex items-start gap-2 text-muted-foreground">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="text-xs uppercase tracking-wide">Space</div>
                  <div className="text-foreground font-medium">{spaceNameById[openBooking.space_id] ?? openBooking.space_id}</div>
                </div>
              </div>

              <div className="flex items-start gap-2 text-muted-foreground">
                <CalendarIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="text-xs uppercase tracking-wide">Date</div>
                  <div className="text-foreground font-medium">
                    {new Date(openBooking.start_time).toLocaleDateString([], {
                      weekday: "long",
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 text-muted-foreground">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="text-xs uppercase tracking-wide">Time range</div>
                  <div className="text-foreground font-medium">
                    {formatTime(openBooking.start_time)}–{formatTime(openBooking.end_time)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Payment</div>
                <PaymentStatusBadge status={openBooking.payment_status} />
              </div>

              <BookingPaymentTimeline bookingId={openBooking.id} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type BookingTypeOption = { id: string; name: string };

function DashboardCalendar({
  spaces,
  spaceFilter,
  setSpaceFilter,
  businessId,
}: {
  spaces: Space[];
  spaceFilter: string;
  setSpaceFilter: (v: string) => void;
  businessId: string;
}) {
  const nav = useNavigate();
  const [date, setDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [bookingTypes, setBookingTypes] = useState<BookingTypeOption[]>([]);

  useEffect(() => {
    supabase.from("booking_types").select("id,name").then(({ data }) => {
      setBookingTypes((data as BookingTypeOption[]) ?? []);
    });
  }, []);

  // Filter is either "all", a space id, or "type:<bookingTypeId>"
  const isTypeFilter = spaceFilter.startsWith("type:");
  const selectedTypeId = isTypeFilter ? spaceFilter.slice(5) : undefined;
  const focusedSpaceId = !isTypeFilter && spaceFilter !== "all" ? spaceFilter : (spaces[0]?.id ?? "");

  // Hide booking types whose name matches an existing space (e.g. "Studio B" appears as both)
  const spaceNames = useMemo(() => new Set(spaces.map((s) => s.name.toLowerCase())), [spaces]);
  const extraBookingTypes = useMemo(
    () => bookingTypes.filter((bt) => !spaceNames.has(bt.name.toLowerCase())),
    [bookingTypes, spaceNames],
  );

  return (
    <div className="p-3 sm:p-4 md:p-6 space-y-4 md:space-y-6">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end sm:justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <div className="eyebrow">Schedule</div>
          <h2 className="serif text-2xl sm:text-3xl md:text-4xl text-foreground leading-tight">Availability calendar</h2>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-xl">Click any booking to see details. Tap a date to focus the day timeline.</p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <select
            value={spaceFilter}
            onChange={(e) => setSpaceFilter(e.target.value)}
            className="flex-1 sm:flex-none text-sm border border-border rounded-md px-3 py-2 bg-card shadow-sm hover:border-foreground/30 focus:outline-none focus:ring-2 focus:ring-ring/40 transition-colors"
          >
            <option value="all">All Spaces</option>
            {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {extraBookingTypes.map((bt) => (
              <option key={`type:${bt.id}`} value={`type:${bt.id}`}>{bt.name}</option>
            ))}
          </select>
          <Button
            size="sm"
            className="shrink-0"
            onClick={() => nav({ to: "/booking", search: { date, space: focusedSpaceId, ...(selectedTypeId ? { bookingType: selectedTypeId } : {}) } })}
          >
            <Plus className="h-4 w-4 mr-1" /> Reserve
          </Button>
        </div>
      </div>

      <BookingAvailability
        spaceId={focusedSpaceId}
        spaces={spaces}
        showAllSpaces={spaceFilter === "all" && !selectedTypeId}
        bookingTypeId={selectedTypeId}
        date={date}
        onDateChange={setDate}
        businessId={businessId}
      />
    </div>
  );
}

function PlaceholderTab({ label }: { label: string }) {
  return (
    <div className="p-12 text-center text-muted-foreground">
      <div className="text-lg font-medium mb-2">{label}</div>
      <div className="text-sm">Coming soon.</div>
    </div>
  );
}

function ActivationBanner({
  state,
  onDismiss,
  onRetry,
}: {
  state: { stage: "verifying" | "activating" | "synced" | "error"; message?: string; role?: string };
  onDismiss: () => void;
  onRetry?: () => void;
}) {
  const stages: Array<{ key: string; label: string }> = [
    { key: "verifying", label: "Verifying session" },
    { key: "activating", label: "Activating membership" },
    { key: "synced", label: "Role synced" },
  ];
  const order: Record<string, number> = { verifying: 0, activating: 1, synced: 2, error: 1 };
  const current = order[state.stage] ?? 0;
  const isError = state.stage === "error";
  const isDone = state.stage === "synced";

  const tone = isError
    ? "border-destructive/40 bg-destructive/5"
    : isDone
    ? "border-emerald-500/40 bg-emerald-500/5"
    : "border-sky-500/40 bg-sky-500/5";

  return (
    <div className={`mb-4 rounded-xl border ${tone} p-4 flex items-start gap-3`}>
      <div className="mt-0.5">
        {isError ? (
          <AlertCircle className="h-5 w-5 text-destructive" />
        ) : isDone ? (
          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
        ) : (
          <Loader2 className="h-5 w-5 text-sky-600 animate-spin" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold">
          {isError
            ? "Activation delayed"
            : isDone
            ? `Membership activated${state.role ? ` — ${state.role}` : ""}`
            : "Finalizing your membership"}
        </div>
        {state.message && (
          <div className="text-xs text-muted-foreground mt-0.5">{state.message}</div>
        )}
        {!isError && (
          <div className="mt-3 flex items-center gap-2">
            {stages.map((s, i) => {
              const reached = i <= current;
              const active = i === current && !isDone;
              return (
                <div key={s.key} className="flex items-center gap-2">
                  <div
                    className={`h-2 w-2 rounded-full ${
                      reached ? (isDone || i < current ? "bg-emerald-500" : "bg-sky-500") : "bg-muted-foreground/30"
                    } ${active ? "animate-pulse" : ""}`}
                  />
                  <span
                    className={`text-[11px] ${
                      reached ? "text-foreground font-medium" : "text-muted-foreground"
                    }`}
                  >
                    {s.label}
                  </span>
                  {i < stages.length - 1 && (
                    <span className="text-muted-foreground/40 text-[10px]">›</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {isError && onRetry && (
          <div className="mt-3">
            <Button size="sm" variant="outline" onClick={onRetry}>
              <Loader2 className="h-3.5 w-3.5 mr-1.5" />
              Retry activation
            </Button>
          </div>
        )}
      </div>
      {(isDone || isError) && (
        <button
          onClick={onDismiss}
          className="p-1 rounded-md hover:bg-muted text-muted-foreground"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function HoursWidget({ userId, refreshKey = 0 }: { userId: string; refreshKey?: number }) {
  const [data, setData] = useState<{ used: number; remaining: number; included: number; plan: string; overage: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const { data: m } = await supabase
        .from("members")
        .select("hours_used_this_month,hours_remaining_this_month,hours_period_start,membership_types(name,hours_included,overage_rate)")
        .eq("user_id", userId)
        .maybeSingle();
      if (cancelled || !m) return;
      const mt = (m as { membership_types: { name?: string; hours_included?: number; overage_rate?: number } | null }).membership_types;
      const included = Number(mt?.hours_included ?? 0);

      // Source-of-truth correction: if stored period predates the current
      // month, the counters are stale (user inactive across rollover or
      // pre-membership-change). Render fresh values until apply_booking_hours
      // persists them on the next booking transition.
      const storedPeriod = (m as { hours_period_start: string | null }).hours_period_start;
      // Compare year/month as strings to avoid timezone-offset false positives
      // (e.g. "2026-05-01" parsed as UTC vs. local first-of-month in negative offsets).
      const now = new Date();
      const currentPeriodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const storedPeriodKey = storedPeriod ? storedPeriod.slice(0, 7) : "";
      const periodIsStale = !storedPeriodKey || storedPeriodKey < currentPeriodKey;

      const used = periodIsStale ? 0 : Number(m.hours_used_this_month ?? 0);
      const remaining = periodIsStale ? included : Number(m.hours_remaining_this_month ?? 0);
      const overHours = Math.max(0, used - included);
      const overage = overHours * Number(mt?.overage_rate ?? 0);
      setData({ used, remaining, included, plan: mt?.name ?? "—", overage });
    };
    void load();

    // Realtime: refresh whenever this user's member row changes (e.g. after
    // a booking is confirmed and apply_booking_hours updates usage).
    const channel = supabase
      .channel(`member-hours-${userId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "members", filter: `user_id=eq.${userId}` },
        () => { void load(); },
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [userId, refreshKey]);

  if (!data || data.included === 0) return null;
  const pct = Math.min(100, (data.used / Math.max(data.included, 1)) * 100);
  return (
    <div className="mb-5 border border-border/60 rounded-xl p-4 bg-white">
      <div className="flex items-center justify-between mb-2">
        <div className="text-sm font-medium">{data.plan} — Monthly hours</div>
        <div className="text-xs text-muted-foreground">{data.used.toFixed(1)} of {data.included} used</div>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className={`h-full transition-all ${pct >= 100 ? "bg-destructive" : "bg-[#0d9488]"}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{data.remaining.toFixed(1)} hrs remaining</span>
        {data.overage > 0 && (
          <span className="text-destructive font-medium">Overage: ${data.overage.toFixed(2)}</span>
        )}
      </div>
    </div>
  );
}
