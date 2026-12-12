import { useEffect, useState } from "react";

export function Snowfall() {
  return (
    <div className="santa-snow" aria-hidden="true">
      {Array.from({ length: 18 }, (_, i) => (
        <span key={i} style={{
          ["--snow-left" as string]: `${(i * 37) % 100}%`,
          ["--snow-delay" as string]: `${-(i % 9) * 1.3}s`,
          ["--snow-duration" as string]: `${9 + (i % 6) * 1.4}s`,
          ["--snow-size" as string]: `${8 + (i % 4) * 3}px`,
        }}>❄</span>
      ))}
    </div>
  );
}

export function GiftBox({ onOpen, opening = false, opened = false, disabled = false }: {
  onOpen?: () => void;
  opening?: boolean;
  opened?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`santa-gift${opening ? " opening" : ""}${opened ? " opened" : ""}`}
      onClick={onOpen}
      disabled={disabled || opening || !onOpen}
      aria-label="Tocca il pacco regalo per scoprire il tuo abbinamento"
    >
      <svg viewBox="0 0 280 250" role="img" aria-hidden="true">
        <ellipse className="gift-shadow" cx="140" cy="222" rx="92" ry="15" />
        <g className="gift-body">
          <rect x="55" y="103" width="170" height="116" rx="15" className="gift-box" />
          <path d="M55 127h170" className="gift-highlight" />
          <rect x="126" y="103" width="30" height="116" className="gift-ribbon" />
          <path d="M67 205c38 9 108 9 146 0" className="gift-shine" />
        </g>
        <g className="gift-lid">
          <rect x="43" y="79" width="194" height="45" rx="13" className="gift-lid-box" />
          <rect x="124" y="79" width="34" height="45" className="gift-ribbon" />
          <path d="M140 80C112 76 84 59 91 38c7-20 34-5 49 42Z" className="gift-bow" />
          <path d="M140 80c28-4 56-21 49-42-7-20-34-5-49 42Z" className="gift-bow" />
          <path d="M140 79c-17-14-21-35-8-43 15 4 19 23 8 43Z" className="gift-bow-center" />
          <circle cx="140" cy="81" r="12" className="gift-knot" />
        </g>
        <g className="gift-sparkles">
          <path d="m42 54 4 10 10 4-10 4-4 10-4-10-10-4 10-4Z" />
          <path d="m232 40 3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" />
          <circle cx="232" cy="144" r="5" />
          <circle cx="37" cy="154" r="4" />
        </g>
      </svg>
    </button>
  );
}

export function Confetti({ active = true }: { active?: boolean }) {
  if (!active) return null;
  const colors = ["#7a263a", "#234f3d", "#b08a3c", "#f5f5f0"];
  return (
    <div className="santa-confetti" aria-hidden="true">
      {Array.from({ length: 34 }, (_, i) => (
        <i key={i} style={{
          ["--confetti-x" as string]: `${((i * 47) % 240) - 120}px`,
          ["--confetti-y" as string]: `${-70 - ((i * 31) % 170)}px`,
          ["--confetti-r" as string]: `${(i % 2 ? 1 : -1) * (90 + (i * 29) % 260)}deg`,
          ["--confetti-delay" as string]: `${(i % 8) * 35}ms`,
          background: colors[i % colors.length],
        }} />
      ))}
    </div>
  );
}

export function SantaCountdown({ exchangeAt }: { exchangeAt: Date | string | null }) {
  const target = exchangeAt ? new Date(exchangeAt) : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [target?.getTime()]);
  if (!target || Number.isNaN(target.getTime())) return null;
  const distance = target.getTime() - now;
  if (distance <= 0) return <div className="santa-countdown"><b>È arrivato il momento dello scambio!</b></div>;
  const days = Math.floor(distance / 86_400_000);
  const hours = Math.floor(distance / 3_600_000) % 24;
  const minutes = Math.floor(distance / 60_000) % 60;
  return (
    <div className="santa-countdown" aria-live="polite">
      <span>Mancano allo scambio dei regali…</span>
      <div><b>{days}<small>giorni</small></b><b>{hours}<small>ore</small></b><b>{minutes}<small>minuti</small></b></div>
    </div>
  );
}
