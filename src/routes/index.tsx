import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Heart, Users, Coffee, Sparkles, Music, Calendar, Check } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Spaces — A members studio for creatives" },
      { name: "description", content: "Spaces is a 100-member creative studio. Two studios, two offices, twenty-four hours a day — by application." },
      { property: "og:title", content: "Spaces — A members studio for creatives" },
      { property: "og:description", content: "An extension of home. A creative business gym. A collaborative network." },
    ],
  }),
  component: Index,
});

const spaces = [
  { name: "Studio A", desc: "Intimate studio with cozy seating for small groups and focused sessions.", icon: Users, tone: "var(--tile-orange)" },
  { name: "Studio B", desc: "Large collaborative space perfect for workshops, events, and group projects.", icon: Coffee, tone: "var(--tile-teal)" },
  { name: "Office A", desc: "Private workspace with modern amenities for productive solo time.", icon: Sparkles, tone: "var(--tile-blue)" },
  { name: "Office B", desc: "Dedicated piano room with acoustic treatment for musicians.", icon: Music, tone: "var(--tile-violet)" },
];

const tiers = [
  {
    name: "Philanthropist", price: "$125", cadence: "/month",
    features: ["Unlimited private time", "Community chat access", "Can host events", "Application required"],
  },
  {
    name: "Entrepreneur", price: "$250", cadence: "/month", featured: true, badge: "Most Popular",
    features: ["Up to 15 private hours/month", "$25/hour overage", "6-month agreement", "Direct signup", "Can host events"],
  },
  {
    name: "Non-Member", price: "Pay-Per-Use", cadence: "",
    features: ["Book spaces as available", "No monthly commitment", "Pay per booking", "Event and ticket access"],
  },
];

const family = [
  { icon: Calendar, t: "Dynamic Events", d: "Yoga sessions, workshops, mixers — there's always something happening." },
  { icon: Users, t: "Collaborative Spirit", d: "Work alongside other creatives, share ideas, and find your next collaborator." },
  { icon: Heart, t: "Supportive Community", d: "A welcoming space where every member is valued and creativity is celebrated." },
];

function Index() {
  return (
    <div className="min-h-screen flex flex-col">
      
      <main className="flex-1">
        {/* HERO */}
        <section
          className="relative overflow-hidden"
          style={{ background: "var(--gradient-hero)" }}
        >
          <div className="container-editorial py-24 md:py-32 text-center">
            <div
              className="mx-auto w-20 h-20 rounded-full flex items-center justify-center shadow-[var(--shadow-soft)]"
              style={{ background: "var(--gradient-mark)" }}
            >
              <Heart className="w-9 h-9 text-white" strokeWidth={1.75} />
            </div>
            <h1 className="mt-8 serif text-foreground">
              <span style={{ color: "#14b8a6" }}>Spaces</span>
            </h1>
            <p className="mt-6 max-w-xl mx-auto text-lg text-muted-foreground leading-relaxed">
              Where creativity meets community. A vibrant space for artists, makers, and dreamers
              to connect, collaborate, and bring their visions to life.
            </p>
            <div className="mt-10 flex flex-wrap gap-3 justify-center">
              <Link to="/auth" search={{ mode: "signup" } as never}>
                <Button size="lg" className="rounded-full px-8 text-white border-0 hover:opacity-90" style={{ background: "var(--gradient-cta)" }}>
                  Apply for Membership
                </Button>
              </Link>
              <Link to="/auth" search={{ mode: "signup" } as never}>
                <Button size="lg" className="rounded-full px-8 text-white border-0 hover:opacity-90" style={{ background: "var(--gradient-cta-teal)" }}>
                  Create Account
                </Button>
              </Link>
              <Link to="/auth">
                <Button size="lg" variant="outline" className="rounded-full px-8 bg-transparent border-2" style={{ borderColor: "#14b8a6", color: "#14b8a6" }}>Sign In</Button>
              </Link>
            </div>
          </div>
        </section>

        {/* SPACES */}
        <section className="bg-background">
          <div className="container-editorial py-24">
            <div className="text-center max-w-2xl mx-auto">
              <h2 className="serif">Your Creative Sanctuary</h2>
              <p className="mt-4 text-muted-foreground">
                Four unique spaces designed to inspire collaboration, focus, and artistic expression.
              </p>
            </div>
            <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {spaces.map(({ name, desc, icon: Icon, tone }) => (
                <div
                  key={name}
                  className="rounded-2xl bg-card p-6 border border-border shadow-[var(--shadow-soft)] hover:-translate-y-1 transition"
                >
                  <div
                    className="w-11 h-11 rounded-xl flex items-center justify-center"
                    style={{ background: tone as string }}
                  >
                    <Icon className="w-5 h-5 text-white" strokeWidth={2} />
                  </div>
                  <h3 className="serif mt-5 text-xl">{name}</h3>
                  <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* MEMBERSHIPS */}
        <section className="bg-background">
          <div className="container-editorial py-20">
            <div className="text-center max-w-2xl mx-auto">
              <h2 className="serif">Membership Options</h2>
              <p className="mt-4 text-muted-foreground">Choose the membership that fits your creative needs.</p>
            </div>
            <div className="mt-14 grid gap-6 md:grid-cols-3">
              {tiers.map((t) => (
                <div
                  key={t.name}
                  className={`relative rounded-2xl p-8 border shadow-[var(--shadow-soft)] bg-card ${
                    t.featured ? "border-[color:var(--tile-teal)] ring-1 ring-[color:var(--tile-teal)]" : "border-border"
                  }`}
                  style={t.featured ? { background: "var(--gradient-warm)" } : undefined}
                >
                  {t.badge && (
                    <span
                      className="absolute -top-3 left-6 text-xs font-medium text-white px-3 py-1 rounded-full"
                      style={{ background: "var(--tile-teal)" }}
                    >
                      {t.badge}
                    </span>
                  )}
                  <div className="serif text-xl">{t.name}</div>
                  <div className="mt-3">
                    <span className="serif text-4xl text-[color:var(--tile-teal)]">{t.price}</span>
                    <span className="text-muted-foreground">{t.cadence}</span>
                  </div>
                  <ul className="mt-6 space-y-2.5 text-sm">
                    {t.features.map((f) => (
                      <li key={f} className="flex gap-2 items-start">
                        <Check className="w-4 h-4 mt-0.5 text-[color:var(--tile-teal)]" />
                        <span className="text-foreground/80">{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAMILY */}
        <section style={{ background: "var(--gradient-warm)" }}>
          <div className="container-editorial py-24 text-center">
            <h2 className="serif">Join Our Creative Family</h2>
            <p className="mt-4 max-w-xl mx-auto text-muted-foreground">
              Connect with like-minded creators, attend inspiring events, and be part of something beautiful.
            </p>
            <div className="mt-14 grid gap-10 md:grid-cols-3">
              {family.map(({ icon: Icon, t, d }) => (
                <div key={t}>
                  <div
                    className="mx-auto w-14 h-14 rounded-full flex items-center justify-center"
                    style={{ background: "var(--gradient-mark)" }}
                  >
                    <Icon className="w-6 h-6 text-white" strokeWidth={1.75} />
                  </div>
                  <h3 className="serif mt-5 text-xl">{t}</h3>
                  <p className="mt-2 text-sm text-muted-foreground max-w-xs mx-auto leading-relaxed">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="bg-background">
          <div className="container-editorial py-24 text-center">
            <h2 className="serif">Ready to Create Together?</h2>
            <p className="mt-4 text-muted-foreground">
              Join our community of 100 creative souls and start your journey today.
            </p>
            <div className="mt-8">
              <Link to="/auth" search={{ mode: "signup" } as never}>
                <Button size="lg" className="rounded-full px-10 text-white border-0" style={{ background: "var(--gradient-cta)" }}>
                  Become a Member
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>
      
    </div>
  );
}
