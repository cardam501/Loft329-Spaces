import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { MessageSquare, Hash, ExternalLink } from "lucide-react";
import { ChatTab } from "./ChatTab";
import { Button } from "@/components/ui/button";

/**
 * Unified "Communication" tab — renders Direct Messaging (private threads)
 * and/or Community Chat (shared channels) based on which modules are
 * licensed for the current business.
 *
 * - Messaging only: shows a link to the dedicated /messages inbox.
 * - Live Chat only: shows the Community Chat channels inline.
 * - Both enabled: shows sub-tabs so admins/members can switch between them.
 * - Neither: parent hides the tab, so this component is never mounted.
 */
export function CommunicationTab({
  userId,
  userName,
  isAdmin,
  messagingOn,
  liveChatOn,
}: {
  userId: string;
  userName: string;
  isAdmin: boolean;
  messagingOn: boolean;
  liveChatOn: boolean;
}) {
  const initial = messagingOn && !liveChatOn ? "direct" : "community";
  const [view, setView] = useState<"direct" | "community">(initial);

  const bothOn = messagingOn && liveChatOn;

  return (
    <div className="p-4 sm:p-6">
      {bothOn && (
        <div className="mb-4 inline-flex rounded-lg border border-border/60 bg-white p-1 text-sm">
          <button
            onClick={() => setView("direct")}
            className={`flex items-center gap-2 rounded-md px-3 py-1.5 ${view === "direct" ? "bg-orange-500 text-white" : "text-muted-foreground hover:text-foreground"}`}
          >
            <MessageSquare className="h-4 w-4" /> Direct Messages
          </button>
          <button
            onClick={() => setView("community")}
            className={`flex items-center gap-2 rounded-md px-3 py-1.5 ${view === "community" ? "bg-orange-500 text-white" : "text-muted-foreground hover:text-foreground"}`}
          >
            <Hash className="h-4 w-4" /> Community Chat
          </button>
        </div>
      )}

      {(bothOn ? view === "direct" : messagingOn && !liveChatOn) && (
        <div className="rounded-xl border border-border/60 bg-white p-6">
          <div className="flex items-start gap-3">
            <MessageSquare className="h-5 w-5 text-orange-500 mt-1" />
            <div className="flex-1">
              <h3 className="font-semibold">Direct Messages</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Private one-to-one and small-group threads — between managers, employees, and members.
              </p>
              <Link to="/messages" className="mt-4 inline-block">
                <Button size="sm" className="gap-2">
                  Open Inbox <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {(bothOn ? view === "community" : liveChatOn && !messagingOn) && (
        <ChatTab userId={userId} userName={userName} isAdmin={isAdmin} />
      )}
    </div>
  );
}
