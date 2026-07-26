import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CreditCard } from "lucide-react";
import { Link } from "@tanstack/react-router";

export function BusinessLockedScreen({
  status, message,
}: { status: "suspended" | "payment_required" | string; message?: string | null }) {
  const isPayment = status === "payment_required";
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <Card className="max-w-lg w-full border-amber-300">
        <CardHeader className="flex flex-row items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-amber-100 flex items-center justify-center">
            {isPayment ? <CreditCard className="h-5 w-5 text-amber-700" />
                       : <AlertTriangle className="h-5 w-5 text-amber-700" />}
          </div>
          <CardTitle className="text-lg">
            {isPayment ? "Payment required" : "Business suspended"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {message ?? (isPayment
              ? "Your business account is paused pending payment. Resolve billing to restore admin access."
              : "This business is currently suspended. Administrative features are unavailable.")}
          </p>
          <div className="flex gap-2">
            {isPayment && (
              <Link to="/membership"><Button size="sm">Resolve billing</Button></Link>
            )}
            <a href="mailto:support@loft329.com"><Button size="sm" variant="outline">Contact support</Button></a>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
