import { CheckCircle2, XCircle, Lock, Sparkles, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  roles: string[];
  spaceName: string;
  spaceAllowsCollaborative: boolean;
  privacy: "shared" | "partial" | "full";
}

// All bookings are now private reservations. Collaborative/shared is a
// background membership benefit, never a booking label.

interface Rule {
  ok: boolean;
  label: string;
  detail: string;
}

function deriveRoleLabel(roles: string[]) {
  if (roles.includes("admin")) return { key: "admin", label: "Admin", tone: "violet" as const };
  if (roles.includes("entrepreneur")) return { key: "entrepreneur", label: "Entrepreneur", tone: "emerald" as const };
  if (roles.includes("philanthropic")) return { key: "philanthropic", label: "Philanthropic", tone: "sky" as const };
  if (roles.includes("pianist")) return { key: "pianist", label: "Pianist", tone: "rose" as const };
  if (roles.includes("member")) return { key: "member", label: "Member", tone: "emerald" as const };
  return { key: "non_member", label: "Non-member", tone: "amber" as const };
}

export function MembershipEligibility({ roles, spaceName, spaceAllowsCollaborative, privacy }: Props) {
  const role = deriveRoleLabel(roles);
  const isAdmin = role.key === "admin";

  const rules: Rule[] = [];

  if (role.key === "non_member") {
    const officeBBlocked = spaceName.toLowerCase().includes("office b");
    rules.push({
      ok: !officeBBlocked,
      label: officeBBlocked ? "Office B restricted" : "Private booking allowed",
      detail: officeBBlocked
        ? "Office B is reserved for Pianist/Admin access."
        : `You can privately reserve ${spaceName} at standard Non-Member rates.`,
    });
    rules.push({
      ok: privacy === "full" || privacy === "partial",
      label: privacy === "shared" ? "Shared mode not allowed" : `Privacy: ${privacy}`,
      detail: privacy === "shared"
        ? "Non-Members cannot use shared/collaborative mode. Choose partial or full privacy."
        : "Private booking — standard Non-Member rates apply.",
    });
    rules.push({
      ok: false,
      label: "Collaborative benefits not included",
      detail: "Member walk-in, shared access, and collaborative content features require an upgraded membership.",
    });
  } else if (role.key === "philanthropic") {
    rules.push({
      ok: true,
      label: "Private bookings allowed",
      detail: `Philanthropic members can book ${spaceName} through the standard private booking flow, subject to availability.`,
    });
    rules.push({
      ok: true,
      label: `Privacy: ${privacy}`,
      detail: "Shared, partial, and full privacy are all permitted for legitimate private bookings.",
    });
    rules.push({
      ok: false,
      label: "Collaborative/shared misuse: blocked",
      detail: "Collaborative/shared access cannot be used as a private production or content-creation space. AI content creation is blocked for Philanthropic regardless of mode.",
    });
  } else if (role.key === "pianist") {
    const ok = spaceName.toLowerCase().includes("office b") ||
               spaceName.toLowerCase().includes("studio b");
    rules.push({
      ok,
      label: ok ? "Pianist allow-list ✓" : "Outside Pianist allow-list",
      detail: ok
        ? "Office B and Studio B are permitted for Pianist. Office B is blocked while Studio B / Suite B / Full Suite is reserved."
        : "Pianist members can only book Office B or Studio B.",
    });
  } else if (role.key === "entrepreneur" || role.key === "member") {
    rules.push({
      ok: true,
      label: "Private reservation access",
      detail: "Your plan permits private reservations across all eligible spaces.",
    });
    rules.push({
      ok: true,
      label: "Content creation allowed",
      detail: "You may run business activities and create content.",
    });
  } else if (isAdmin) {
    rules.push({
      ok: true,
      label: "Admin override",
      detail: "Full system access. No booking restrictions apply.",
    });
  }

  const allOk = rules.every((r) => r.ok);

  const toneClass = {
    violet: "border-violet-500/30 bg-violet-500/5 text-violet-700 dark:text-violet-300",
    emerald: "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
    sky: "border-sky-500/30 bg-sky-500/5 text-sky-700 dark:text-sky-300",
    rose: "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300",
    amber: "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300",
  }[role.tone];

  return (
    <div className="rounded-2xl border border-border/60 bg-card/90 backdrop-blur overflow-hidden">
      <div className="px-5 py-3 border-b border-border/60 bg-muted/30 flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Your access
        </div>
        <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide rounded-full border px-2 py-0.5", toneClass)}>
          <ShieldCheck className="h-3 w-3" /> {role.label}
        </span>
      </div>
      <div className="p-5 space-y-3">
        <div className={cn(
          "rounded-lg border px-3 py-2 text-xs flex items-start gap-2",
          allOk
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        )}>
          {allOk ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> : <Lock className="h-4 w-4 mt-0.5 shrink-0" />}
          <div>
            <div className="font-semibold">
              {allOk ? "Eligible for this booking" : "Restrictions apply"}
            </div>
            <div className="opacity-90">
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3" /> Private reservation
              </span>
            </div>
          </div>
        </div>

        <ul className="space-y-2">
          {rules.map((r, i) => (
            <li key={i} className="flex items-start gap-2 text-xs">
              {r.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 mt-0.5 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
              )}
              <div>
                <div className="font-medium text-foreground">{r.label}</div>
                <div className="text-muted-foreground">{r.detail}</div>
              </div>
            </li>
          ))}
        </ul>

        {role.key === "philanthropic" && (
          <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px] text-sky-800 dark:text-sky-200 flex items-start gap-2">
            <Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>
              Collaborative bookings are for community use only. AI content-creation
              requests are blocked at the server level for Philanthropic access.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
