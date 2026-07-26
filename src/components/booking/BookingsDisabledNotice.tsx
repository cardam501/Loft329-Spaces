import { Ban } from "lucide-react";

interface Props {
  variant?: "page" | "inline";
  title?: string;
  message?: string;
}

/**
 * Rendered in place of booking UI when the active business does not have the
 * `bookings` feature enabled (see useFeature('bookings')).
 */
export function BookingsDisabledNotice({
  variant = "inline",
  title = "Bookings are not available",
  message = "Your current plan does not include the Bookings module. Contact your administrator to enable it.",
}: Props) {
  if (variant === "page") {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: "var(--gradient-hero)" }}>
        <main className="flex-1 container-editorial px-4 sm:px-6 py-20 flex items-center justify-center">
          <div className="max-w-md w-full rounded-2xl border border-border/60 bg-card/80 backdrop-blur p-8 text-center space-y-3">
            <Ban className="h-10 w-10 mx-auto text-muted-foreground" />
            <h1 className="text-xl font-semibold">{title}</h1>
            <p className="text-sm text-muted-foreground">{message}</p>
          </div>
        </main>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-dashed border-border/60 bg-muted/30 p-6 text-center space-y-2">
      <Ban className="h-6 w-6 mx-auto text-muted-foreground" />
      <div className="text-sm font-semibold">{title}</div>
      <p className="text-xs text-muted-foreground">{message}</p>
    </div>
  );
}
