import { createClient } from "@supabase/supabase-js";

const URL_BASE = import.meta.env.VITE_SUPABASE_URL as string;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string;
// Runs the function next to the database instead of next to the visitor: one
// long hop from the phone, then every database call is a short one.
const REGION = (import.meta.env.VITE_FUNCTION_REGION as string) || "";
const ENDPOINT = `${URL_BASE}/functions/v1/mixer${REGION ? `?forceFunctionRegion=${encodeURIComponent(REGION)}` : ""}`;

export const supabase = createClient(URL_BASE, KEY, { auth: { persistSession: false } });

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

// A request that has had no answer for this long is given up on. On a busy
// venue network a request can stall without failing, and a page that waited
// for it for ever would stop updating until someone reloaded it.
const TIMEOUT_MS = 15000;

export async function api<T = unknown>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const gate = new AbortController();
  const timer = setTimeout(() => gate.abort(), TIMEOUT_MS);
  let json: { data?: unknown; error?: { code?: string; message?: string } } | null;
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: KEY },
      body: JSON.stringify({ action, ...body }),
      signal: gate.signal,
    });
    json = await res.json().catch((e) => {
      if (gate.signal.aborted) throw e;
      return null;
    });
  } catch {
    throw new ApiError("offline", "Can't reach the server. Check your connection.");
  } finally {
    clearTimeout(timer);
  }
  if (!json || json.error) {
    throw new ApiError(json?.error?.code ?? "server", json?.error?.message ?? "Something went wrong. Please try again.");
  }
  return json.data as T;
}

export function eventCode(): string {
  const fromUrl = new URLSearchParams(location.search).get("e");
  return (fromUrl || (import.meta.env.VITE_EVENT_CODE as string) || "demo").toLowerCase();
}

export function store(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return value;
  } catch {
    return null;
  }
}

export type Phase = "lobby" | "seating" | "vote" | "wheel" | "table" | "room" | "finished";

export type EventInfo = {
  code: string;
  name: string;
  phase: Phase;
  round: number;
  totalRounds: number;
  /** Minutes of table discussion each round. */
  roundMinutes: number;
  roomMinutes: number;
  voteSeconds: number;
  votesEach: number;
  /** False when the event runs without the wheel: the top vote is the topic. */
  wheel?: boolean;
  /** Links shown as QR codes on the "Stay in touch" slide. */
  joinLinks?: { label: string; note: string; url: string }[];
  tableSize: number;
  /** One name per round for its group of topics. */
  groupNames: string[];
  /** When the running timer ends (voting, table or room discussion). */
  endsAt: string | null;
  /** Seconds left on a paused timer. While it is set there is no endsAt. */
  pausedLeft?: number | null;
  /** The slide the big screen is showing in place of the event, if any. */
  slide?: number | null;
  feedbackUrl: string | null;
  cardLine: string | null;
  /** Lines a host offers for the keepsake card at this event. */
  cardBylines?: string[];
  practice: boolean;
  serverNow: string;
};

export type RoundInfo = {
  number: number;
  group: string;
  /** The top topics once voting has closed. Vote counts are only sent to the big screen and the host. */
  top: { id: string; text: string; votes?: number }[];
  topicId: string | null;
  topic: string | null;
  spunAt: string | null;
  /** A host chose the topic without the wheel. */
  picked?: boolean;
};

export type Seat = { name: string; host: boolean };
export type RoomTable = { number: number; guests: Seat[] };

export const tableColor = (n: number) => `var(--t${((n - 1) % 8) + 1})`;
