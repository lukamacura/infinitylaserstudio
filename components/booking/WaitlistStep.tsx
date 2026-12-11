"use client";

import { AlertCircle, CalendarClock, Check, Sparkles } from "lucide-react";
import { cascade, type DayOption } from "@/components/booking/shared";
import {
  WAIT_MAX, WAIT_MIN, WAIT_PRESETS, waitTimeOptions, hhmm, shortDay, type WaitWindow,
} from "@/lib/waitlist";

/**
 * Lista čekanja, one question per screen like the booking itself:
 * which days (WaitDays) → what time (WaitTime) → who: the booking's own
 * details screen (contactForm in components/BookingModal.tsx), plus "were you
 * here before". Nothing is booked: the staff call from /cekanje, returning
 * clients first (sql/waitlist_manual.sql).
 */

const TIMES = waitTimeOptions();

// ── 1. Days ───────────────────────────────────────────────────────────────────

export function WaitDays(p: {
  accentHex: string;
  /** Days the studio works and the treatment fits its hours (bookings aside). */
  dayOptions: DayOption[];
  days: string[];
  onToggleDay: (date: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4 pb-2">
      <div
        className="flex items-start gap-3 px-3.5 sm:px-5 py-3 sm:py-4 rounded-xl sm:rounded-2xl border"
        style={{ borderColor: `${p.accentHex}33`, backgroundColor: `${p.accentHex}0D` }}
      >
        <CalendarClock size={20} className="shrink-0 mt-0.5" style={{ color: p.accentHex }} />
        <p className="text-xs sm:text-sm font-poppins text-foreground/75 leading-relaxed">
          Izaberi jedan ili više dana kad možeš da dođeš. Kad se tada oslobodi termin,{" "}
          <span className="font-semibold text-foreground">javljamo ti se telefonom</span>.
          <span className="block mt-1.5 text-foreground/55">
            Prijava ne zakazuje termin - termin je tvoj kad ga potvrdiš sa nama.
          </span>
        </p>
      </div>

      {p.dayOptions.length === 0 ? (
        <div className="flex items-center gap-2 sm:gap-3 p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-foreground/5 text-foreground/50 text-sm sm:text-base font-poppins">
          <AlertCircle size={16} />
          Studio narednih dana ne radi.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3" role="group" aria-label="Dani">
          {p.dayOptions.map((day, index) => {
            const on = p.days.includes(day.date);
            return (
              <button
                key={day.date}
                type="button"
                aria-pressed={on}
                onClick={() => p.onToggleDay(day.date)}
                style={{
                  ...cascade(index, 45, 8),
                  ...(on ? { borderColor: p.accentHex, backgroundColor: `${p.accentHex}1A` } : {}),
                }}
                className={`bm-card-in relative flex flex-col items-start p-4 sm:p-5 rounded-2xl sm:rounded-3xl border-2 text-left cursor-pointer transition-colors ${
                  on ? "" : "border-foreground/8 hover:border-foreground/20"
                }`}
              >
                {on && (
                  <span
                    className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 w-5 h-5 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: p.accentHex }}
                  >
                    <Check size={13} strokeWidth={3} className="text-black/80" />
                  </span>
                )}
                <p className="text-sm sm:text-base md:text-lg font-bold font-poppins leading-tight" style={on ? { color: p.accentHex } : undefined}>
                  {day.isToday ? "Danas" : day.label}
                </p>
                <p className="text-xs sm:text-sm text-foreground/50 font-poppins mt-0.5">{day.shortDate}</p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── 2. Time ───────────────────────────────────────────────────────────────────

export function WaitTime(p: {
  accentHex: string;
  /** Text colour on the accent. */
  accentOnHex: string;
  window: WaitWindow;
  onWindowChange: (w: WaitWindow) => void;
  /** Free terms in the chosen days and window right now - booked directly instead. */
  freeNow: { date: string; times: string[] }[];
  onPickFree: (date: string, time: string) => void;
}) {
  const preset = WAIT_PRESETS.find((x) => x.window.from === p.window.from && x.window.to === p.window.to)?.key ?? null;
  const select = "px-2.5 py-1.5 rounded-lg border-2 border-foreground/10 bg-[var(--bm-surface)] text-foreground font-semibold cursor-pointer focus:outline-none";

  return (
    <div className="flex flex-col gap-5 sm:gap-6 pb-2">
      <div className="grid grid-cols-2 gap-2 sm:gap-3" role="radiogroup" aria-label="Kada može da počne tretman">
        {WAIT_PRESETS.map((x, index) => {
          const on = preset === x.key;
          const range = x.window.from <= WAIT_MIN && x.window.to >= WAIT_MAX
            ? "ceo dan"
            : x.window.from <= WAIT_MIN ? `do ${hhmm(x.window.to)}`
            : x.window.to >= WAIT_MAX ? `od ${hhmm(x.window.from)}`
            : `${hhmm(x.window.from)} – ${hhmm(x.window.to)}`;
          return (
            <button
              key={x.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => p.onWindowChange(x.window)}
              style={{
                ...cascade(index, 45, 8),
                ...(on ? { borderColor: p.accentHex, backgroundColor: `${p.accentHex}1A` } : {}),
              }}
              className={`bm-card-in flex flex-col items-start p-4 sm:p-5 rounded-2xl sm:rounded-3xl border-2 text-left cursor-pointer transition-colors ${
                on ? "" : "border-foreground/8 hover:border-foreground/20"
              }`}
            >
              <span className="text-sm sm:text-base md:text-lg font-bold font-poppins leading-tight" style={on ? { color: p.accentHex } : undefined}>
                {x.label}
              </span>
              <span className="text-xs sm:text-sm text-foreground/50 font-poppins mt-0.5">{range}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm sm:text-base font-poppins text-foreground/60">
        <span>Ili tačno: početak od</span>
        <select
          aria-label="Najranije"
          value={p.window.from}
          onChange={(e) => {
            const from = Number(e.target.value);
            p.onWindowChange({ from, to: Math.max(p.window.to, from + 30) });
          }}
          className={select}
        >
          {TIMES.filter((m) => m < TIMES[TIMES.length - 1]).map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}
        </select>
        <span>do</span>
        <select
          aria-label="Najkasnije"
          value={p.window.to}
          onChange={(e) => {
            const to = Number(e.target.value);
            p.onWindowChange({ from: Math.min(p.window.from, to - 30), to });
          }}
          className={select}
        >
          {TIMES.filter((m) => m > TIMES[0]).map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}
        </select>
      </div>

      {/* Already free in that window - book it now instead of waiting. */}
      {p.freeNow.length > 0 && (
        <div className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border-2 border-emerald-400/40 bg-emerald-400/10">
          <p className="flex items-center gap-2 text-sm sm:text-base font-semibold font-poppins text-emerald-200">
            <Sparkles size={16} className="shrink-0" />
            U to vreme već ima slobodnih termina - zakaži odmah:
          </p>
          <div className="flex flex-col gap-2 mt-3">
            {p.freeNow.map((d) => (
              <div key={d.date} className="flex flex-wrap items-center gap-1.5">
                <span className="w-20 shrink-0 text-xs sm:text-sm font-poppins text-foreground/60">{shortDay(d.date)}</span>
                {d.times.slice(0, 6).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => p.onPickFree(d.date, t)}
                    className="px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold font-poppins bg-emerald-400/20 text-emerald-100 hover:bg-emerald-400/30 cursor-pointer transition-colors"
                  >
                    {t}
                  </button>
                ))}
                {d.times.length > 6 && (
                  <span className="text-xs font-poppins text-foreground/45">+{d.times.length - 6}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
