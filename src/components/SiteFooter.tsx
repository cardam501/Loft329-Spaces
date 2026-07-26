export function SiteFooter() {
  return (
    <footer className="border-t border-border mt-24">
      <div className="container-editorial py-12 grid gap-8 md:grid-cols-3">
        <div>
          <div className="serif text-xl">Spaces</div>
          <p className="mt-3 text-sm text-muted-foreground max-w-xs">
            An extension of home. A creative business gym. A collaborative network.
          </p>
        </div>
        <div className="text-sm">
          <div className="eyebrow mb-3">Visit</div>
          <p className="text-muted-foreground">329 Studio Lane<br/>Open 24 hours to members</p>
        </div>
        <div className="text-sm">
          <div className="eyebrow mb-3">Membership</div>
          <p className="text-muted-foreground">100 active members. By application.</p>
        </div>
      </div>
      <div className="border-t border-border">
        <div className="container-editorial py-4 text-xs text-muted-foreground flex justify-between">
          <span>© {new Date().getFullYear()} Spaces</span>
          <span>An extension of home.</span>
        </div>
      </div>
    </footer>
  );
}
