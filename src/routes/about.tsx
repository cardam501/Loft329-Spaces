import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/about")({
  head: () => ({ meta: [{ title: "About — Spaces" }, { name: "description", content: "Spaces is a 100-member creative studio for entrepreneurs, influencers, and approved creatives." }] }),
  component: () => (
    <div className="min-h-screen flex flex-col">
      
      <main className="flex-1 container-editorial py-20 max-w-3xl">
        <div className="eyebrow mb-4">About</div>
        <h1 className="mb-8">A studio that operates in two layers.</h1>
        <div className="space-y-6 text-lg leading-relaxed text-foreground/80">
          <p>Spaces is built around a simple idea: most studios force you to choose between renting time and joining a community. We do both — and the rules of the house make it work.</p>
          <p><strong>Private booking always wins.</strong> If a space is privately reserved, the booker controls it. When nothing is privately booked, eligible members can use the space as collaborative shared access — for working, meeting, creating community.</p>
          <p>We cap membership at 100. We're for entrepreneurs, influencers, business owners, approved creatives, and community-minded members who want a professional extension of home.</p>
        </div>
      </main>
      
    </div>
  ),
});
