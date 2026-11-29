"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { LOCATIONS, type LocationId } from "@/lib/locations";
import { laserLabel, type Laser } from "@/lib/lasers";
import {
  fmtCardNumber, fmtDate, fmtDayMonth, fmtEnergy, frequencyFor, isManualHz, parseEnergy, parseHz, regionsFor, rowLaser,
  sortRegions, sortRows, todayStr, MAX_ENERGY_J, MAX_HZ,
  type ClientDraft, type Karton, type KartonActions, type KartonClient, type KartonEntry, type KartonRow, type RegionCatalog,
  type StudioLasers,
} from "@/lib/kartoni";
import KartonClientSheet from "./KartonClientSheet";
import KartonRowSheet from "./KartonRowSheet";

/**
 * One region on one date. On Stari (and in Sombor) the energy is typed and the
 * frequency follows; on Novi both are typed. Saves once focus leaves the cell,
 * so going from J to Hz in the same cell is one save.
 */
function EnergyCell({
  label,
  entry,
  manualHz,
  onSave,
}: {
  label: string;
  entry: KartonEntry | undefined;
  /** Hz is typed here too (isManualHz). */
  manualHz: boolean;
  onSave: (energy: number | null, hz: number | null | undefined) => Promise<void>;
}) {
  const savedJ = entry?.energy_j ?? null;
  const savedHz = entry?.frequency_hz ?? null;
  const [jText, setJText] = useState(savedJ === null ? "" : fmtEnergy(savedJ));
  const [hzText, setHzText] = useState(savedHz === null ? "" : String(savedHz));
  const [failed, setFailed] = useState(false);
  const hzInput = useRef<HTMLInputElement>(null);

  const energy = parseEnergy(jText);
  const hz = manualHz ? parseHz(hzText) : null;
  const badJ = energy === "invalid";
  const badHz = hz === "invalid";

  async function commit() {
    if (badJ || badHz) return;
    if (energy === savedJ && (!manualHz || hz === savedHz)) return;
    setFailed(false);
    try {
      await onSave(energy, manualHz ? hz : undefined);
    } catch {
      setFailed(true);
    }
  }

  const empty = energy === null && (!manualHz || hz === null);
  const planned = !!entry?.planned && empty;
  const problem = badJ
    ? `Energija: do ${MAX_ENERGY_J} J`
    : badHz
      ? `Frekvencija: ceo broj od 1 do ${MAX_HZ}`
      : failed
        ? "Nije sačuvano. Dodirnite polje i pokušajte ponovo."
        : null;

  return (
    <td className="karton-cell">
      <div
        className={`karton-cell-box${planned ? " is-planned" : ""}${!empty && !problem ? " is-filled" : ""}${problem ? " is-error" : ""}`}
        title={problem ?? undefined}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void commit();
        }}
      >
        <span className="karton-energy-line">
          <input
            type="text"
            inputMode="decimal"
            enterKeyHint={manualHz ? "next" : "done"}
            autoComplete="off"
            aria-label={`Energija u džulima, ${label}`}
            aria-invalid={badJ}
            placeholder="—"
            value={jText}
            onChange={(e) => { setJText(e.target.value); setFailed(false); }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (manualHz) hzInput.current?.focus();
              else e.currentTarget.blur();
            }}
            className="karton-energy"
          />
          <span className="karton-unit">J</span>
        </span>
        {manualHz ? (
          <span className="karton-hz-line">
            <input
              ref={hzInput}
              type="text"
              inputMode="numeric"
              enterKeyHint="done"
              autoComplete="off"
              aria-label={`Frekvencija u hercima, ${label}`}
              aria-invalid={badHz}
              placeholder="—"
              value={hzText}
              onChange={(e) => { setHzText(e.target.value); setFailed(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              className="karton-hz-input"
            />
            <span className="karton-unit">Hz</span>
          </span>
        ) : badJ ? (
          <span className="karton-hz karton-cell-error">do {MAX_ENERGY_J} J</span>
        ) : failed ? (
          <span className="karton-hz karton-cell-error">greška</span>
        ) : (
          <span className="karton-hz">{typeof energy === "number" && <><b>{frequencyFor(energy)}</b> Hz</>}</span>
        )}
      </div>
    </td>
  );
}

/** Autosaving note: while typing, on leaving the field, and on leaving the page. */
function NoteField({
  initial,
  onSave,
}: {
  initial: string;
  onSave: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState(initial);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const lastSaved = useRef(initial);
  const latest = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(onSave);
  useEffect(() => { saveRef.current = onSave; });

  const flush = useRef(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const value = latest.current;
    if (value === lastSaved.current) return;
    setState("saving");
    try {
      await saveRef.current(value);
      lastSaved.current = value;
      setState((s) => (s === "saving" ? "saved" : s));
    } catch {
      setState("failed");
    }
  });

  useEffect(() => {
    const save = flush.current;
    const onHide = () => { if (document.visibilityState === "hidden") void save(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void save();
    };
  }, []);

  function change(value: string) {
    setNote(value);
    latest.current = value;
    setState("idle");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush.current(), 800);
  }

  return (
    <section className="px-3 sm:px-6 pt-5 pb-2">
      <div className="karton-postit">
        <div className="flex items-baseline justify-between gap-3 mb-1">
          <label htmlFor="karton-note" className="karton-postit-label">Napomena</label>
          <span className="karton-printed" aria-live="polite">
            {state === "saving" && "čuvam…"}
            {state === "saved" && "sačuvano"}
            {state === "failed" && <b>nije sačuvano, proverite internet</b>}
          </span>
        </div>
        <textarea
          id="karton-note"
          rows={4}
          maxLength={5000}
          value={note}
          placeholder="Reakcije kože, lekovi, dogovori…"
          onChange={(e) => change(e.target.value)}
          onBlur={() => void flush.current()}
          className="karton-note"
        />
      </div>
    </section>
  );
}

function clientDraft(client: KartonClient): ClientDraft {
  return {
    name: client.name,
    phone: client.phone ?? "",
    email: client.email ?? "",
    gender: client.gender,
  };
}

/**
 * The card itself: a coloured header band, the client with what matters
 * marked, dates down and regions across (each row tagged with its laser), the
 * note as a sticky note at the bottom. Holds no database code - everything
 * goes through `actions`.
 */
export default function KartonPaper({
  karton,
  catalog,
  lasers,
  location,
  actions,
  update,
}: {
  karton: Karton;
  catalog: RegionCatalog;
  /** Each studio's lasers; a studio with more than one shows the laser on every row. */
  lasers: StudioLasers;
  /** The studio a new row is for, until someone picks the other one. */
  location: LocationId;
  actions: KartonActions;
  /** Always from the latest state: saves of two cells can finish in any order. */
  update: (change: (current: Karton) => Karton) => void;
}) {
  const [rowSheet, setRowSheet] = useState<{ row: KartonRow | null } | null>(null);
  const [editingClient, setEditingClient] = useState(false);
  const today = todayStr();

  const { client, rows } = karton;
  const offered = useMemo(() => regionsFor(catalog, client.gender), [catalog, client.gender]);
  const columns = useMemo(
    () => sortRegions(rows.flatMap((r) => r.entries.map((e) => e.region)), offered),
    [rows, offered],
  );

  const done = rows.filter((r) => r.date <= today);
  const lastVisit = done[done.length - 1]?.date ?? null;
  const nextVisit = rows.find((r) => r.date > today)?.date ?? null;

  /** The lasers this client has been on, as stickers in the header. */
  const usedLasers = useMemo(() => {
    const seen = new Map<string, Laser>();
    for (const r of rows) {
      const l = rowLaser(lasers, r.location, r.laser);
      if (l) seen.set(`${r.location}:${l.laser}`, l);
    }
    return [...seen.values()];
  }, [rows, lasers]);

  /** Lasers where Hz is typed, for the footer. */
  const manualLasers = LOCATIONS.flatMap((l) => (lasers[l.id] ?? []).filter((x) => x.auto_frequency === false));

  /** "+ Regija" works on today's row, or else the newest one, or starts the first. */
  const rowForNewColumn = rows.find((r) => r.date === today) ?? rows[rows.length - 1] ?? null;
  const lastRegions = rows[rows.length - 1]?.entries.map((e) => e.region) ?? [];
  /** A new row starts on the laser this client was last on at that studio - their energies are set for it. */
  const defaultLaser = (loc: LocationId) =>
    [...rows].reverse().find((r) => r.location === loc)?.laser ?? lasers[loc]?.[0]?.laser ?? 1;

  async function saveCell(row: KartonRow, region: string, energy: number | null, hz: number | null | undefined) {
    const planned = row.entries.find((e) => e.region === region)?.planned ?? false;
    const saved = await actions.saveEnergy(row.id, region, energy, planned, hz);
    update((k) => ({
      ...k,
      rows: k.rows.map((r) => {
        if (r.id !== row.id) return r;
        const others = r.entries.filter((e) => e.region !== region);
        return { ...r, entries: saved ? [...others, saved] : others };
      }),
    }));
  }

  async function saveRow(date: string, rowLocation: LocationId, laser: number, regions: string[]) {
    const editing = rowSheet?.row ?? null;
    if (editing) {
      const saved = await actions.updateRow(editing, date, rowLocation, laser, regions);
      update((k) => ({ ...k, rows: sortRows(k.rows.map((r) => (r.id === saved.id ? saved : r))) }));
    } else {
      const added = await actions.addRow(karton.id, date, rowLocation, laser, regions);
      update((k) => ({ ...k, rows: sortRows([...k.rows, added]) }));
    }
    setRowSheet(null);
  }

  async function deleteRow() {
    const editing = rowSheet?.row;
    if (!editing) return;
    await actions.deleteRow(editing.id);
    update((k) => ({ ...k, rows: k.rows.filter((r) => r.id !== editing.id) }));
    setRowSheet(null);
  }

  return (
    <article className="karton-paper">
      {/* Header band, printed on the card stock */}
      <div className="karton-band">
        <span className="karton-band-title">Infinity Laser Studio</span>
        <span className="karton-band-sub">Karton<span className="hidden sm:inline"> klijenta</span></span>
      </div>
      <span className="karton-hole" aria-hidden="true" />

      {/* Client */}
      <header className="px-4 sm:px-6 pt-3 pb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="karton-stickers min-w-0">
            {client.gender && (
              <span className="karton-sticker is-gender">{client.gender === "muskarci" ? "Muškarac" : "Žena"}</span>
            )}
            {usedLasers.map((l) => (
              <span key={`${l.laser}:${l.name}`} className="karton-sticker" data-laser={l.laser}>{laserLabel(l)}</span>
            ))}
          </div>
          <span className="karton-stamp shrink-0">Nº {fmtCardNumber(karton.number)}</span>
        </div>

        <div className="flex items-start justify-between gap-2 mt-2.5">
          <h1 className="karton-name min-w-0"><span className="karton-hl">{client.name}</span></h1>
          <button
            type="button"
            onClick={() => setEditingClient(true)}
            aria-label="Izmeni podatke klijenta"
            className="karton-printed w-11 h-11 -mr-1.5 flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer shrink-0"
          >
            <Pencil size={18} />
          </button>
        </div>

        <div className="grid sm:grid-cols-2 sm:gap-x-6 mt-1.5">
          <div className="karton-field">
            <span className="karton-field-label">Telefon</span>
            {client.phone ? (
              <a className="karton-field-value is-phone" href={`tel:${client.phone.replace(/\s/g, "")}`}>{client.phone}</a>
            ) : (
              <span className="karton-field-value karton-field-empty">nije upisan</span>
            )}
          </div>
          <div className="karton-field">
            <span className="karton-field-label">Email</span>
            {client.email ? (
              <a className="karton-field-value" href={`mailto:${client.email}`}>{client.email}</a>
            ) : (
              <span className="karton-field-value karton-field-empty">nije upisan</span>
            )}
          </div>
        </div>

        <dl className="karton-summary">
          <div>
            <dt>Tretmana</dt>
            <dd>{done.length}</dd>
          </div>
          <div>
            <dt>Poslednji</dt>
            <dd>{lastVisit ? fmtDate(lastVisit) : "—"}</dd>
          </div>
          <div className={nextVisit ? "is-next" : undefined}>
            <dt>Sledeći</dt>
            <dd>{nextVisit ? fmtDate(nextVisit) : "nije zakazan"}</dd>
          </div>
        </dl>
      </header>

      {/* Dates down, regions across */}
      <div className="karton-scroll">
        <table className="karton-table">
          <thead>
            <tr>
              <th scope="col" className="karton-date">Datum</th>
              {columns.map((c) => <th key={c} scope="col">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isToday = row.date === today;
              const isFuture = row.date > today;
              const laser = rowLaser(lasers, row.location, row.laser);
              const manualHz = isManualHz(lasers, row.location, row.laser);
              return (
                <tr
                  key={row.id}
                  data-laser={laser ? row.laser : undefined}
                  className={isToday ? "karton-row-today" : isFuture ? "karton-row-future" : undefined}
                >
                  <th scope="row" className="karton-date">
                    <button
                      type="button"
                      className="karton-date-button"
                      onClick={() => setRowSheet({ row })}
                      aria-label={`Izmeni red ${fmtDate(row.date)}${laser ? `, ${laserLabel(laser)}` : ""}`}
                    >
                      <span className="karton-date-day">{fmtDayMonth(row.date)}</span>
                      <span className="karton-date-sub">{row.date.slice(0, 4)} · {row.location === "sombor" ? "SO" : "NS"}</span>
                      {(laser || isToday || isFuture) && (
                        <span className="karton-date-tags">
                          {laser && <span className="karton-laser-tag" data-laser={row.laser}>{laser.name}</span>}
                          {isToday && <span className="karton-today-tag">Danas</span>}
                          {isFuture && <span className="karton-future-tag">zakazano</span>}
                        </span>
                      )}
                    </button>
                  </th>
                  {columns.map((region) => {
                    const entry = row.entries.find((e) => e.region === region);
                    return (
                      <EnergyCell
                        // A cell changed from outside starts over from the new value.
                        key={`${region}:${entry?.energy_j ?? ""}:${manualHz ? entry?.frequency_hz ?? "" : ""}:${manualHz}`}
                        label={`${region}, ${fmtDate(row.date)}`}
                        entry={entry}
                        manualHz={manualHz}
                        onSave={(energy, hz) => saveCell(row, region, energy, hz)}
                      />
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {rows.length === 0 && (
        <>
          <p className="karton-printed karton-empty px-4 sm:px-6 py-3">
            Karton je prazan. Red za termin se dodaje sam kad klijent zakaže, a stare tretmane možete prepisati ovde.
          </p>
          <div className="karton-blank-line" aria-hidden="true" />
        </>
      )}

      <div className="karton-add-bar">
        <button type="button" className="karton-add-row" onClick={() => setRowSheet({ row: null })}>
          <Plus size={17} strokeWidth={2.5} /> Novi red
        </button>
        <button type="button" className="karton-add-row" onClick={() => setRowSheet({ row: rowForNewColumn })}>
          <Plus size={17} strokeWidth={2.5} /> Regija
        </button>
      </div>

      <NoteField
        initial={karton.note}
        onSave={async (note) => {
          await actions.saveNote(karton.id, note);
          update((k) => ({ ...k, note }));
        }}
      />

      <footer className="karton-printed px-4 sm:px-6 pt-2 pb-5 space-y-1">
        <p>Frekvencija se računa sama: ispod 15 J <b>10 Hz</b>, od 15 J naviše <b>7 Hz</b>.</p>
        {manualLasers.map((l) => (
          <p key={`${l.laser}:${l.name}`}>
            <span className="karton-laser-tag" data-laser={l.laser}>{laserLabel(l)}</span> J i Hz se upisuju ručno, ništa se ne računa.
          </p>
        ))}
      </footer>

      {rowSheet && (
        <KartonRowSheet
          row={rowSheet.row}
          defaults={{ date: today, location, regions: lastRegions }}
          regions={offered}
          lasers={lasers}
          defaultLaser={defaultLaser}
          onClose={() => setRowSheet(null)}
          onSave={saveRow}
          onDelete={rowSheet.row ? deleteRow : undefined}
        />
      )}

      {editingClient && (
        <KartonClientSheet
          title="Podaci klijenta"
          submitLabel="Sačuvaj"
          initial={clientDraft(client)}
          onClose={() => setEditingClient(false)}
          onSubmit={async (draft) => {
            try {
              const saved = await actions.saveClient(client.id, draft);
              update((k) => ({ ...k, client: saved }));
              setEditingClient(false);
              return null;
            } catch {
              return "Nije sačuvano. Proverite internet i pokušajte ponovo.";
            }
          }}
        />
      )}
    </article>
  );
}
