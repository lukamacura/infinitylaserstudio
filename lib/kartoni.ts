/**
 * The treatment cards: types, the rules the card shows, and every call the
 * /kartoni pages make. Tables and triggers live in sql/kartoni.sql.
 */
import { supabase } from "./supabase";
import { LOCATIONS, type LocationId } from "./locations";
import { SINGLE_LASER, laserLabel, type Laser } from "./lasers";

export type KartonGender = "zene" | "muskarci";

export type KartonEntry = {
  region: string;
  energy_j: number | null;
  frequency_hz: number | null;
  /** Booked or picked for this date: an empty cell the staff still has to fill. */
  planned: boolean;
};

export type KartonRow = {
  id: string;
  date: string;
  location: LocationId;
  /** The laser of this treatment (sql/karton_laser.sql): the booking's, or picked by hand. */
  laser: number;
  /** The booking this row came from; null for a row added by hand. */
  reservation_id: string | null;
  created_at: string;
  entries: KartonEntry[];
};

export type KartonClient = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  gender: KartonGender | null;
};

export type Karton = {
  id: string;
  number: number;
  note: string;
  client: KartonClient;
  rows: KartonRow[];
};

export type KartonListItem = {
  karton_id: string;
  number: number;
  client_id: string;
  name: string;
  name_norm: string;
  phone: string | null;
  email: string | null;
  rows_count: number;
  last_date: string | null;
  next_date: string | null;
  total: number;
};

export type KartonTodayItem = {
  karton_id: string;
  number: number;
  name: string;
  start_time: string | null;
  regions: string[];
  filled: number;
  laser: number;
  /** "Stari", "Novi" - only where the studio has more than one laser. */
  laser_name: string | null;
};

export type ClientDraft = {
  name: string;
  phone: string;
  email: string;
  gender: KartonGender | null;
};

// ── Energy and frequency ──────────────────────────────────────────────────────

const FREQUENCY_LIMIT_J = 15;
export const MAX_ENERGY_J = 100;

/** Below 15 J: 10 Hz, from 15 J up: 7 Hz. Mirrored in karton_frequency, which has the last word. */
export function frequencyFor(energy: number): number {
  return energy < FREQUENCY_LIMIT_J ? 10 : 7;
}

export const MAX_HZ = 99;

/** A typed frequency (Novi laser): a whole number 1-99, nothing, or something that can't be saved. */
export function parseHz(text: string): number | null | "invalid" {
  const clean = text.trim();
  if (clean === "") return null;
  if (!/^\d{1,2}$/.test(clean)) return "invalid";
  const value = Number(clean);
  return value >= 1 && value <= MAX_HZ ? value : "invalid";
}

/** What was typed into a cell: a number, nothing, or something that can't be saved. */
export function parseEnergy(text: string): number | null | "invalid" {
  const clean = text.trim().replace(",", ".");
  if (clean === "") return null;
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(clean)) return "invalid";
  const value = Number(clean);
  return value > 0 && value <= MAX_ENERGY_J ? value : "invalid";
}

/** 12.5 → "12,5" - the decimal comma a phone's keypad types back. */
export function fmtEnergy(energy: number): string {
  return String(Number(energy)).replace(".", ",");
}

// ── Dates ─────────────────────────────────────────────────────────────────────

export function todayStr(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** "2026-10-07" → "7.10." */
export function fmtDayMonth(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(d)}.${Number(m)}.`;
}

/** "2026-10-07" → "7.10.2026." */
export function fmtDate(date: string): string {
  return `${fmtDayMonth(date)}${date.slice(0, 4)}.`;
}

export function fmtCardNumber(number: number): string {
  return String(number).padStart(4, "0");
}

/** Serbian plural: 1 karton · 2-4 kartona · 5+ kartona, 1 red · 2-4 reda · 5+ redova. */
export function plural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// ── Regions (the card's columns) ──────────────────────────────────────────────

/**
 * The columns one service stands for. A combo is two regions, usually at two
 * energies; whole body is the regions it covers (not the face, which is booked
 * next to it). Mirrored in karton_service_regions.
 */
export function regionsOfService(name: string, gender: KartonGender): string[] {
  if (name.toLowerCase().includes("celo telo")) {
    return gender === "muskarci"
      ? ["Pazuh", "Ruke", "Grudi", "Stomak", "Leđa", "Noge"]
      : ["Pazuh", "Ruke", "Noge", "Intima"];
  }
  return name.trim().split(/\s+(?:\+|i)\s+/).map((x) => x.charAt(0).toUpperCase() + x.slice(1));
}

/** Every region the studio treats, per gender, in price-list order. */
export type RegionCatalog = Record<KartonGender, string[]>;
export const EMPTY_CATALOG: RegionCatalog = { zene: [], muskarci: [] };

export function buildCatalog(services: { name: string; gender: string }[]): RegionCatalog {
  const out: RegionCatalog = { zene: [], muskarci: [] };
  for (const s of services) {
    if (s.gender !== "zene" && s.gender !== "muskarci") continue;
    const list = out[s.gender];
    // Whole body only repeats regions that are on the list anyway.
    if (s.name.toLowerCase().includes("celo telo")) continue;
    for (const r of regionsOfService(s.name, s.gender)) if (!list.includes(r)) list.push(r);
  }
  return out;
}

/** The regions to offer for a client - their gender's first, then the other's. */
export function regionsFor(catalog: RegionCatalog, gender: KartonGender | null): string[] {
  const first = gender === "muskarci" ? catalog.muskarci : catalog.zene;
  const second = gender === "muskarci" ? catalog.zene : catalog.muskarci;
  return gender ? first : [...first, ...second.filter((r) => !first.includes(r))];
}

/** Columns in price-list order, anything typed by hand after them. */
export function sortRegions(regions: Iterable<string>, order: string[]): string[] {
  const rank = (r: string) => {
    const i = order.indexOf(r);
    return i === -1 ? order.length : i;
  };
  return [...new Set(regions)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "sr"));
}

export function sortRows(rows: KartonRow[]): KartonRow[] {
  return [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
}

// ── Lasers ────────────────────────────────────────────────────────────────────

/** Each studio's lasers, lowest number first (Novi Sad: Stari, Novi). */
export type StudioLasers = Record<LocationId, Laser[]>;

/** One laser per studio - what the card shows until the real list is loaded. */
export const SINGLE_LASERS: StudioLasers = Object.fromEntries(
  LOCATIONS.map((l) => [l.id, SINGLE_LASER]),
) as StudioLasers;

/** A row's laser - null where the studio has only one, so there is nothing to tell apart. */
export function rowLaser(lasers: StudioLasers, location: LocationId, laser: number): Laser | null {
  const list = lasers[location] ?? SINGLE_LASER;
  if (list.length < 2) return null;
  return list.find((l) => l.laser === laser) ?? { laser, name: `Laser ${laser}`, active_from: null };
}

/** "Stari laser" for a row - null where the studio has only one. */
export function rowLaserLabel(lasers: StudioLasers, location: LocationId, laser: number): string | null {
  const found = rowLaser(lasers, location, laser);
  return found ? laserLabel(found) : null;
}

/**
 * On this laser J and Hz are both typed in (Novi); elsewhere Hz follows the
 * energy. Mirrored in karton_entries_before, which has the last word.
 */
export function isManualHz(lasers: StudioLasers, location: LocationId, laser: number): boolean {
  return (lasers[location] ?? SINGLE_LASER).find((l) => l.laser === laser)?.auto_frequency === false;
}

/** A refusal the staff can act on; its message is shown as it is. */
export class KartonError extends Error {}

// ── Calls ─────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 40;
export const KARTONI_PAGE_SIZE = PAGE_SIZE;

export async function searchKartoni(query: string, offset = 0): Promise<KartonListItem[]> {
  const { data, error } = await supabase.rpc("karton_search", { p_query: query, p_limit: PAGE_SIZE, p_offset: offset });
  if (error) throw error;
  return (data ?? []) as KartonListItem[];
}

export async function fetchKartoniToday(location: LocationId): Promise<KartonTodayItem[]> {
  const { data, error } = await supabase.rpc("karton_today", { p_location: location });
  if (error) throw error;
  const items = (data ?? []) as KartonTodayItem[];
  todayCache.set(location, items);
  return items;
}

// ── Caches: what was already loaded opens at once ────────────────────────────
//
// The price list's regions and the lasers hardly ever change: they are kept in
// localStorage and refreshed in the background. Cards and lists hold health
// notes, so they stay in memory only - they live while the tab does, which is
// enough to make going back and forth between the list and a card instant.

const STATIC_KEY = "ils-kartoni-static-v1";

type StaticCache = { catalog?: RegionCatalog; lasers?: StudioLasers };

function readStatic(): StaticCache {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(localStorage.getItem(STATIC_KEY) ?? "{}") as StaticCache; } catch { return {}; }
}

const staticCache: StaticCache = readStatic();

function writeStatic(patch: StaticCache) {
  Object.assign(staticCache, patch);
  try { localStorage.setItem(STATIC_KEY, JSON.stringify(staticCache)); } catch { /* storage blocked - it is only loaded again */ }
}

export function cachedCatalog(): RegionCatalog {
  return staticCache.catalog ?? EMPTY_CATALOG;
}

export function cachedLasers(): StudioLasers {
  return staticCache.lasers ?? SINGLE_LASERS;
}

const cardCache = new Map<string, Karton>();
const cardLoads = new Map<string, Promise<Karton | null>>();
const todayCache = new Map<LocationId, KartonTodayItem[]>();
let listCache: { query: string; items: KartonListItem[]; hasMore: boolean } | null = null;

export function cachedKarton(id: string): Karton | null {
  return cardCache.get(id) ?? null;
}

/** Keeps the card as it is now on screen, so opening it again shows the latest. */
export function rememberKarton(karton: Karton) {
  cardCache.set(karton.id, karton);
}

export function cachedToday(location: LocationId): KartonTodayItem[] | null {
  return todayCache.get(location) ?? null;
}

/** The list as last shown, for coming back to it from a card. */
export function cachedList(query: string) {
  return listCache && listCache.query === query ? listCache : null;
}

export function rememberList(query: string, items: KartonListItem[], hasMore: boolean) {
  listCache = { query, items, hasMore };
}

export async function fetchRegionCatalog(): Promise<RegionCatalog> {
  const { data, error } = await supabase
    .from("services")
    .select("name, gender")
    .eq("active", true)
    .order("sort_order");
  if (error) throw error;
  const catalog = buildCatalog(data ?? []);
  writeStatic({ catalog });
  return catalog;
}

export async function fetchStudioLasers(): Promise<StudioLasers> {
  const { data, error } = await supabase
    .from("lasers")
    .select("location, laser, name, active_from, auto_frequency")
    .order("laser");
  if (error) throw error;
  const out = { ...SINGLE_LASERS };
  for (const loc of LOCATIONS) {
    const mine = (data ?? [])
      .filter((l) => l.location === loc.id)
      .map(({ laser, name, active_from, auto_frequency }) => ({ laser, name, active_from, auto_frequency }));
    if (mine.length > 0) out[loc.id] = mine;
  }
  writeStatic({ lasers: out });
  return out;
}

const KARTON_SELECT = `
  id, number, note,
  client:clients ( id, name, phone, email, gender ),
  rows:karton_rows ( id, date, location, laser, reservation_id, created_at,
    entries:karton_entries ( region, energy_j, frequency_hz, planned ) )
`;

function readKarton(data: unknown): Karton {
  const karton = data as Karton;
  return { ...karton, rows: sortRows(karton.rows) };
}

/** Always asks the database; the answer is kept for the next time the card opens. */
export function fetchKarton(id: string): Promise<Karton | null> {
  const running = cardLoads.get(id);
  if (running) return running;
  const load = (async () => {
    const { data, error } = await supabase.from("kartoni").select(KARTON_SELECT).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) {
      cardCache.delete(id);
      return null;
    }
    const karton = readKarton(data);
    cardCache.set(id, karton);
    return karton;
  })();
  cardLoads.set(id, load);
  void load.finally(() => cardLoads.delete(id)).catch(() => {});
  return load;
}

/** A card about to be opened (a finger on its link): start loading it now. */
export function prefetchKarton(id: string) {
  if (cardCache.has(id) || cardLoads.has(id)) return;
  fetchKarton(id).catch(() => { /* the card page loads it again and reports the failure */ });
}

/** Today's cards, all in one request, so the ones the staff open next are already here. */
export async function prefetchKartoni(ids: string[]) {
  const missing = [...new Set(ids)].filter((id) => !cardCache.has(id) && !cardLoads.has(id));
  if (missing.length === 0) return;
  const { data, error } = await supabase.from("kartoni").select(KARTON_SELECT).in("id", missing.slice(0, 50));
  if (error) return;
  for (const row of data ?? []) {
    const karton = readKarton(row);
    if (!cardCache.has(karton.id)) cardCache.set(karton.id, karton);
  }
}

export type CreateKartonResult =
  | { status: "created"; id: string }
  | { status: "exists"; id: string; name: string }
  | { status: "invalid_name" };

export async function createKarton(draft: ClientDraft, force = false): Promise<CreateKartonResult> {
  const { data, error } = await supabase.rpc("karton_create", {
    p_name: draft.name,
    p_phone: draft.phone,
    p_email: draft.email,
    p_gender: draft.gender,
    p_force: force,
  });
  if (error) throw error;
  listCache = null;
  return data as unknown as CreateKartonResult;
}

export async function kartonForReservation(reservationId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("karton_for_reservation", { p_reservation_id: reservationId });
  if (error) throw error;
  return data ?? null;
}

/** Everything a card can do, passed in so the card itself holds no database code. */
export type KartonActions = {
  /** `hz` only on a laser where it is typed (isManualHz); elsewhere the database works it out. */
  saveEnergy: (rowId: string, region: string, energy: number | null, planned: boolean, hz?: number | null) => Promise<KartonEntry | null>;
  saveNote: (kartonId: string, note: string) => Promise<void>;
  saveClient: (clientId: string, draft: ClientDraft) => Promise<KartonClient>;
  addRow: (kartonId: string, date: string, location: LocationId, laser: number, regions: string[]) => Promise<KartonRow>;
  updateRow: (row: KartonRow, date: string, location: LocationId, laser: number, regions: string[]) => Promise<KartonRow>;
  deleteRow: (rowId: string) => Promise<void>;
  deleteKarton: (id: string) => Promise<void>;
  mergeKartoni: (keepId: string, dropId: string) => Promise<void>;
  search: (query: string) => Promise<KartonListItem[]>;
};

const ENTRY_COLUMNS = "region, energy_j, frequency_hz, planned";
const ROW_COLUMNS = `id, date, location, laser, reservation_id, created_at, entries:karton_entries ( ${ENTRY_COLUMNS} )`;

type SetLaserResult =
  | { status: "ok" | "unchanged"; laser: number }
  | { status: "slot_taken"; clash_name: string; clash_start: string; clash_end: string }
  | { status: "laser_off" | "inactive" | "not_found" | "forbidden" | "invalid_input" };

/**
 * A row from a booking changes laser by moving the booking (admin_set_laser,
 * sql/lasers_phase1.sql), so the card and the calendar never disagree; its
 * trigger then writes the laser to the row. Returns false when the booking is
 * cancelled or gone - then the row is the card's own and is changed directly.
 */
async function moveBookingLaser(reservationId: string, laser: number): Promise<boolean> {
  const { data, error } = await supabase.rpc("admin_set_laser", { p_id: reservationId, p_laser: laser });
  if (error) throw error;
  const result = data as unknown as SetLaserResult;
  switch (result.status) {
    case "ok":
    case "unchanged":
      return true;
    case "inactive":
    case "not_found":
      return false;
    case "slot_taken":
      throw new KartonError(`Taj laser je tada zauzet: ${result.clash_name}, ${result.clash_start}–${result.clash_end}. Ništa nije promenjeno.`);
    case "laser_off":
      throw new KartonError("Taj laser tog dana još nije radio. Ništa nije promenjeno.");
    case "forbidden":
      throw new KartonError("Prijava je istekla. Osvežite stranicu i prijavite se ponovo.");
    default:
      throw new KartonError("Laser nije promenjen. Ništa nije sačuvano.");
  }
}

export const kartonActions: KartonActions = {
  /** Returns the saved cell, or null when clearing it removed it from the row. */
  async saveEnergy(rowId, region, energy, planned, hz) {
    if (energy === null && (hz ?? null) === null && !planned) {
      const { error } = await supabase.from("karton_entries").delete().eq("row_id", rowId).eq("region", region);
      if (error) throw error;
      return null;
    }
    const { data, error } = await supabase
      .from("karton_entries")
      .upsert(
        hz === undefined ? { row_id: rowId, region, energy_j: energy } : { row_id: rowId, region, energy_j: energy, frequency_hz: hz },
        { onConflict: "row_id,region" },
      )
      .select(ENTRY_COLUMNS)
      .single();
    if (error) throw error;
    return data as KartonEntry;
  },

  async saveNote(kartonId, note) {
    const { error } = await supabase.from("kartoni").update({ note }).eq("id", kartonId);
    if (error) throw error;
  },

  async saveClient(clientId, draft) {
    const { data, error } = await supabase
      .from("clients")
      .update({
        name: draft.name.trim(),
        phone: draft.phone.trim() || null,
        email: draft.email.trim() || null,
        gender: draft.gender,
      })
      .eq("id", clientId)
      .select("id, name, phone, email, gender")
      .single();
    if (error) throw error;
    return data as KartonClient;
  },

  async addRow(kartonId, date, location, laser, regions) {
    const { data, error } = await supabase
      .from("karton_rows")
      .insert({ karton_id: kartonId, date, location, laser })
      .select("id, date, location, laser, reservation_id, created_at")
      .single();
    if (error) throw error;
    const row = data as Omit<KartonRow, "entries">;
    if (regions.length === 0) return { ...row, entries: [] };
    const { data: entries, error: entriesError } = await supabase
      .from("karton_entries")
      .insert(regions.map((region) => ({ row_id: row.id, region, planned: true })))
      .select(ENTRY_COLUMNS);
    if (entriesError) {
      // A row without its cells is worse than no row - take it back.
      await supabase.from("karton_rows").delete().eq("id", row.id);
      throw entriesError;
    }
    return { ...row, entries: (entries ?? []) as KartonEntry[] };
  },

  async updateRow(row, date, location, laser, regions) {
    // First, so a refused laser leaves the whole row as it was.
    const viaBooking = laser !== row.laser && location === row.location && row.reservation_id !== null
      && await moveBookingLaser(row.reservation_id, laser);
    // Moving the booking re-syncs the row from it (date, studio, booked regions),
    // so the date and studio are written again here; the laser is already on it.
    if (date !== row.date || location !== row.location || laser !== row.laser) {
      const { error } = await supabase
        .from("karton_rows")
        .update(viaBooking ? { date, location } : { date, location, laser })
        .eq("id", row.id);
      if (error) throw error;
    }
    // The cells as they are now - the re-sync may have put a booked region back.
    let current = row.entries.map((e) => e.region);
    if (viaBooking) {
      const { data, error } = await supabase.from("karton_entries").select("region").eq("row_id", row.id);
      if (error) throw error;
      current = (data ?? []).map((e) => e.region);
    }
    const removed = current.filter((r) => !regions.includes(r));
    if (removed.length > 0) {
      const { error } = await supabase.from("karton_entries").delete().eq("row_id", row.id).in("region", removed);
      if (error) throw error;
    }
    const added = regions.filter((r) => !current.includes(r));
    if (added.length > 0) {
      const { error } = await supabase
        .from("karton_entries")
        .insert(added.map((region) => ({ row_id: row.id, region, planned: true })));
      if (error) throw error;
    }
    const { data, error } = await supabase.from("karton_rows").select(ROW_COLUMNS).eq("id", row.id).single();
    if (error) throw error;
    return data as unknown as KartonRow;
  },

  async deleteRow(rowId) {
    const { error } = await supabase.from("karton_rows").delete().eq("id", rowId);
    if (error) throw error;
  },

  async deleteKarton(id) {
    const { error } = await supabase.rpc("karton_delete", { p_id: id });
    if (error) throw error;
    cardCache.delete(id);
    listCache = null;
  },

  async mergeKartoni(keepId, dropId) {
    const { error } = await supabase.rpc("karton_merge", { p_keep: keepId, p_drop: dropId });
    if (error) throw error;
    cardCache.delete(dropId);
    cardCache.delete(keepId);
    listCache = null;
  },

  search: (query) => searchKartoni(query),
};
