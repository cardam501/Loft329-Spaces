// Custom Roles & Permissions — module catalog and shared types.
//
// Owners/Admins always have full access; custom roles only grant access to
// non-sensitive operational modules. Owner-only surfaces (Billing, Branding,
// Domains, Role Management itself) are intentionally NOT listed here so
// custom roles can never be granted access to them.

export const PERMISSION_LEVELS = ["none", "view", "manage"] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

export type PermissionModuleKey =
  | "bookings"
  | "events"
  | "staff"
  | "messaging"
  | "live_chat"
  | "notifications"
  | "analytics"
  | "members"
  | "applications"
  | "spaces"
  | "memberships";

export const PERMISSION_MODULES: {
  key: PermissionModuleKey;
  label: string;
  description: string;
}[] = [
  { key: "bookings",     label: "Bookings",       description: "Reservations, approvals, block rules" },
  { key: "events",       label: "Events",         description: "Event scheduling and attendance" },
  { key: "staff",        label: "Staff / Employees", description: "Roster, shifts, availability" },
  { key: "messaging",    label: "Messaging",      description: "Direct messages between users" },
  { key: "live_chat",    label: "Community Chat", description: "Shared community channels" },
  { key: "notifications", label: "Notifications", description: "Notification center" },
  { key: "analytics",    label: "Analytics",      description: "Business analytics dashboards" },
  { key: "members",      label: "Members",        description: "Member roster and profiles" },
  { key: "applications", label: "Applications",   description: "Application review queue" },
  { key: "spaces",       label: "Spaces",         description: "Space definitions & inventory" },
  { key: "memberships",  label: "Memberships",    description: "Membership tiers & pricing" },
];

export type PermissionMap = Partial<Record<PermissionModuleKey, PermissionLevel>>;

/** Owner-only tabs — never available to custom roles. */
export const OWNER_ONLY_TABS = [
  "billing",
  "branding",
  "roles",
  "custom-roles",
  "webhooks",
  "audit",
  "module-blocks",
] as const;

export function levelSatisfies(current: PermissionLevel | undefined, required: PermissionLevel): boolean {
  const rank: Record<PermissionLevel, number> = { none: 0, view: 1, manage: 2 };
  return rank[current ?? "none"] >= rank[required];
}
