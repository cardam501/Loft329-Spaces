import { Calendar, Building2, MessageSquare, LifeBuoy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { Thread } from "@/lib/messaging";

const META: Record<Thread["kind"], { label: string; tone: string; Icon: typeof Calendar }> = {
  event: { label: "Event", tone: "bg-orange-100 text-orange-700", Icon: Calendar },
  booking: { label: "Booking", tone: "bg-blue-100 text-blue-700", Icon: Building2 },
  business_announcement: { label: "Announcement", tone: "bg-violet-100 text-violet-700", Icon: MessageSquare },
  support: { label: "Support", tone: "bg-emerald-100 text-emerald-700", Icon: LifeBuoy },
};

export function ContextChip({ thread }: { thread: Thread }) {
  const m = META[thread.kind];
  const ref = thread.event_id ?? thread.booking_id ?? thread.business_id ?? "";
  return (
    <Badge variant="outline" className={`gap-1 ${m.tone}`}>
      <m.Icon className="h-3 w-3" />
      <span>{m.label}</span>
      {ref ? <span className="opacity-60 ml-1 truncate max-w-[120px]">· {ref.slice(0, 8)}</span> : null}
    </Badge>
  );
}
