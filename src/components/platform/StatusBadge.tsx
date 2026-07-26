import { cn } from "@/lib/utils";

const STATUS_STYLES: Record<string, string> = {
  Draft: "bg-muted text-muted-foreground border-border",
  "Setup Incomplete": "bg-amber-100 text-amber-900 border-amber-200",
  "Payment Required": "bg-orange-100 text-orange-900 border-orange-200",
  Active: "bg-emerald-100 text-emerald-900 border-emerald-200",
  Suspended: "bg-rose-100 text-rose-900 border-rose-200",
  "Internal Use": "bg-indigo-100 text-indigo-900 border-indigo-200",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        STATUS_STYLES[status] ?? "bg-muted text-muted-foreground border-border",
        className,
      )}
    >
      {status}
    </span>
  );
}
