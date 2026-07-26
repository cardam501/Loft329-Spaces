import { useState } from "react";
import { useTenant } from "@/lib/tenant-context";

export function DevBusinessSwitcher() {
  const { tenant, availableTenants, setTenantById } = useTenant();
  const [open, setOpen] = useState(true);

  // Strictly gated: only renders in dev builds, OR when an explicit
  // localStorage opt-in flag is present (for QA on preview builds).
  // Never leaks into production unless a tester sets the flag manually.
  const isDev = import.meta.env.DEV;
  const hasFlag =
    typeof window !== "undefined" &&
    window.localStorage.getItem("lovable.dev_switcher") === "1";
  if (!isDev && !hasFlag) return null;


  return (
    <div
      style={{
        position: "fixed",
        bottom: 16,
        right: 16,
        zIndex: 9999,
        fontFamily: "system-ui, sans-serif",
      }}
    >
      {open ? (
        <div
          style={{
            background: "rgba(20,20,20,0.92)",
            color: "#fff",
            borderRadius: 12,
            padding: 12,
            minWidth: 240,
            boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
            backdropFilter: "blur(8px)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
              fontSize: 11,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              opacity: 0.7,
            }}
          >
            <span>Dev · Business Switcher</span>
            <button
              onClick={() => setOpen(false)}
              style={{
                background: "transparent",
                color: "#fff",
                border: "none",
                cursor: "pointer",
                fontSize: 14,
                lineHeight: 1,
              }}
              aria-label="Hide switcher"
            >
              ×
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {availableTenants.map((t) => {
              const active = t.business_id === tenant.business_id;
              return (
                <button
                  key={t.business_id}
                  onClick={() => setTenantById(t.business_id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: active ? "1px solid #fff" : "1px solid rgba(255,255,255,0.15)",
                    background: active ? "rgba(255,255,255,0.08)" : "transparent",
                    color: "#fff",
                    cursor: "pointer",
                    textAlign: "left",
                    fontSize: 13,
                  }}
                >
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 4,
                      background: `linear-gradient(135deg, ${t.branding.primary_color}, ${t.branding.secondary_color})`,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{t.name}</div>
                    <div style={{ fontSize: 10, opacity: 0.65 }}>{t.status}</div>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <button
          onClick={() => setOpen(true)}
          style={{
            background: "rgba(20,20,20,0.92)",
            color: "#fff",
            border: "none",
            borderRadius: 999,
            padding: "8px 14px",
            cursor: "pointer",
            fontSize: 12,
            boxShadow: "0 6px 18px rgba(0,0,0,0.25)",
          }}
        >
          🏢 {tenant.name}
        </button>
      )}
    </div>
  );
}
