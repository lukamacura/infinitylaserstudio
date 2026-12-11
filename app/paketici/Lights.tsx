/** Soft blurred lights, like a string of fairy lights out of focus. */
export default function Lights() {
  const lights = [
    { top: "6%", left: "4%", size: 70, color: "var(--accent)", t: "5s", d: "0s" },
    { top: "16%", left: "84%", size: 90, color: "var(--pk-rose)", t: "6s", d: "1.2s" },
    { top: "58%", left: "6%", size: 60, color: "var(--pk-rose)", t: "4.6s", d: "0.6s" },
    { top: "72%", left: "86%", size: 80, color: "var(--accent)", t: "5.6s", d: "2s" },
    { top: "38%", left: "46%", size: 160, color: "var(--accent)", t: "7s", d: "0.3s" },
  ];
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {lights.map((l, i) => (
        <span
          key={i}
          className="pk-bokeh"
          style={{
            top: l.top, left: l.left, width: l.size, height: l.size,
            background: `color-mix(in srgb, ${l.color} 45%, transparent)`,
            ["--t" as string]: l.t, ["--delay" as string]: l.d,
          }}
        />
      ))}
    </div>
  );
}
