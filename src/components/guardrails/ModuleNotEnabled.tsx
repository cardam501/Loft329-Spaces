import { Card, CardContent } from "@/components/ui/card";
import { Lock } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export function ModuleNotEnabled({ moduleLabel }: { moduleLabel: string }) {
  return (
    <div className="container-editorial py-16">
      <Card className="max-w-md mx-auto border-dashed">
        <CardContent className="py-10 text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-full bg-muted flex items-center justify-center">
            <Lock className="h-5 w-5 text-muted-foreground" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">Module Not Included in Package</h2>
            <p className="text-sm text-muted-foreground mt-1">
              The {moduleLabel} module is not part of your current plan. Contact your
              administrator to enable it for this business.
            </p>
          </div>
          <Link to="/dashboard"><Button size="sm" variant="outline">Back to dashboard</Button></Link>
        </CardContent>
      </Card>
    </div>
  );
}
