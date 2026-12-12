"use client";

export default function CallConnectingOverlay({
  label,
}: {
  label: string;
}) {
  return (
    <div
      className="cm-call-connecting-overlay"
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        display: "grid",
        placeItems: "center",
        background: "rgba(255, 255, 255, 0.82)",
        pointerEvents: "auto",
      }}
    >
      <div
        style={{
          padding: "16px 22px",
          borderRadius: 16,
          background: "#111827",
          color: "#fff",
          fontWeight: 900,
          fontSize: 16,
          letterSpacing: "0.04em",
          boxShadow: "0 8px 24px rgba(15, 23, 42, 0.18)",
        }}
      >
        {label}
      </div>
    </div>
  );
}
