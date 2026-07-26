import { showWriteError } from "@/lib/rls-error";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

type Business = { id: string; name: string; status: string; status_reason: string | null; status_message: string | null };
const STATUSES = ["active", "payment_required", "suspended"];

export function BusinessStatusTab() {
  const [items, setItems] = useState<Business[]>([]);

  async function load() {
    const { data } = await supabase.from("businesses")
      .select("id,name,status,status_reason,status_message").order("name");
    setItems((data ?? []) as Business[]);
  }
  useEffect(() => { void load(); }, []);

  async function save(b: Business) {
    const { error } = await supabase.from("businesses")
      .update({ status: b.status, status_reason: b.status_reason, status_message: b.status_message } as never)
      .eq("id", b.id);
    if (error) { showWriteError(error); return; }
    toast.success("Status saved");
    await load();
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Business Status Controls</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {items.map((b) => (
          <div key={b.id} className="border rounded p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-medium">{b.name}</div>
              <Badge variant="outline">{b.status}</Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <Select value={b.status} onValueChange={(v) => setItems((p) => p.map((x) => x.id === b.id ? { ...x, status: v } : x))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input placeholder="Reason (internal)" value={b.status_reason ?? ""}
                onChange={(e) => setItems((p) => p.map((x) => x.id === b.id ? { ...x, status_reason: e.target.value } : x))} />
              <Input placeholder="Message shown to admins" value={b.status_message ?? ""}
                onChange={(e) => setItems((p) => p.map((x) => x.id === b.id ? { ...x, status_message: e.target.value } : x))} />
            </div>
            <Button size="sm" onClick={() => void save(b)}>Save</Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
