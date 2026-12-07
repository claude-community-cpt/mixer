import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, eventCode, store, tableColor, type EventInfo, type RoundInfo, type Seat } from "./api";
import { clock, useLive, useRefreshAtZero, useSpin, useTimer } from "./useLive";
import { Brand } from "./Brand";
import { drawCard, GENERAL_LINES, LINES, MAX_CARD_LINE, MAX_CARD_NAME, STICKER_CHOICES, stickerFor } from "./card";

type GuestView = {
  event: EventInfo;
  /** cardEmails: how many more times the card can be emailed. 0 or missing: not offered. */
  me: { name: string; left: boolean; cardEmails?: number };
  round: RoundInfo | null;
  table: null | { number: number; moved: boolean; iAmHost: boolean; host: string | null; mates: Seat[]; newFaces: number | null };
  topics: null | {
    mine: { text: string; status: "approved" | "pending" | "hidden" }[];
    canSuggest: boolean;
  };
  vote: null | { options: { id: string; text: string }[]; mine: string[]; max: number };
  rating: null | { mine: boolean | null };
};

function deviceId() {
  let id = store("tm:device");
  if (!id) {
    id = crypto.randomUUID?.() ?? String(Math.random()).slice(2) + Date.now();
    store("tm:device", id);
  }
  return id;
}

export function Guest() {
  const code = useMemo(eventCode, []);
  const tokenKey = `tm:${code}:token`;
  const [token, setToken] = useState<string | null>(() => store(tokenKey));
  const live = useLive<GuestView>(code, token ? () => api("view", { token }) : null, [token], { calm: true });

  // The server no longer knows this phone (data wiped, or removed by the host).
  const forgotten = live.error?.code === "no_guest";
  useEffect(() => {
    if (token && forgotten) {
      store(tokenKey, null);
      setToken(null);
    }
  }, [token, forgotten, tokenKey]);

  return (
    <main className="guest">
      <Brand />
      {!token ? (
        <Join code={code} onJoined={(t) => { store(tokenKey, t); setToken(t); }} />
      ) : !live.data ? (
        <p className="sub">{live.stale ? "Trying to connect..." : "Loading..."}</p>
      ) : (
        <Joined view={live.data} token={token} refresh={live.refresh} />
      )}
      {live.stale && live.data && (
        <p className="banner" role="status">
          Reconnecting. {live.data.table ? `Your table is still ${live.data.table.number}.` : "Hang tight."}
        </p>
      )}
      <footer>A volunteer-run community tool. Not an Anthropic product.</footer>
    </main>
  );
}

function Join({ code, onJoined }: { code: string; onJoined: (token: string) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // What the event is called, and whether it has a sign-up list to match against.
  // Until we know, the email box stays hidden.
  const [info, setInfo] = useState<{ name: string; asksEmail: boolean; practice: boolean; emailsCards?: boolean } | null>(null);
  const [asksEmail, setAsksEmail] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let on = true;
    api<{ name: string; asksEmail: boolean; practice: boolean; emailsCards?: boolean }>("info", { code })
      .then((d) => { if (on) { setInfo(d); setAsksEmail(!!d.asksEmail); } })
      .catch(() => {});
    return () => { on = false; };
  }, [code]);

  async function join(anyway: boolean) {
    if (!name.trim()) return setError("Type a first name to join.");
    if (asksEmail && !email.trim()) return setError("Type the email address you registered with.");
    setBusy(true);
    setError("");
    try {
      const d = await api<{ token: string }>("join", { code, name, deviceId: deviceId(), ...(asksEmail ? { email, anyway } : {}) });
      onJoined(d.token);
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      // The server asks for an email if a sign-up list was loaded after this page opened.
      if (e?.code === "bad_email") setAsksEmail(true);
      setNotFound(e?.code === "email_not_found");
      setError(e ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); join(false); }} className="stack">
      <h1 className="welcome"><small>Welcome to</small> {info?.name ?? " "}</h1>
      {info?.practice && <p className="warn">This is a practice event. Nothing here is real.</p>}
      <p className="sub">Pop in your first name and we'll give you a table.</p>
      <label className="label" htmlFor="name">First name</label>
      <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoComplete="given-name" autoFocus />
      {asksEmail && (
        <>
          <label className="label" htmlFor="email">Email you registered with</label>
          <input id="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254}
            value={email} onChange={(e) => { setEmail(e.target.value); setNotFound(false); }} aria-describedby="email-note" />
          <p className="fine" id="email-note">
            {info?.emailsCards
              ? "Only used to match you to your event sign-up. We don't store it, and we only email you if you ask for your card at the end."
              : "Only used to match you to your event sign-up. We don't store it and we won't email you."}
          </p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="primary big" disabled={busy}>{busy ? "Joining..." : "Get my table"}</button>
      {notFound && (
        <button type="button" className="big" disabled={busy} onClick={() => join(true)}>Join anyway and tell a host</button>
      )}
      <p className="fine">
        Your first name is shown to other guests and on the big screen, and deleted after the event.
        {asksEmail && " Been here already today? Use the same name and email to pick up where you were."}
      </p>
    </form>
  );
}

function Joined({ view, token, refresh }: { view: GuestView; token: string; refresh: () => void }) {
  const { event, me, table, round } = view;
  const { left, paused, running } = useTimer(event);
  useRefreshAtZero(running, refresh);
  const spin = useSpin(round?.spunAt, event.serverNow);
  const steps = (
    <div className="steps" role="img" aria-label={`Round ${round?.number ?? 1} of ${event.totalRounds}`}>
      {Array.from({ length: event.totalRounds }, (_, i) => <i key={i} className={(round?.number ?? 0) > i ? "on" : ""} />)}
    </div>
  );

  if (me.left) {
    return <div className="stack"><h1>Thanks for coming, {me.name}</h1><p className="sub">You've been marked as gone. If that's a mistake, tell a host and they'll bring you back.</p></div>;
  }
  if (event.phase === "finished") return <Finished event={event} name={me.name} token={token} emails={me.cardEmails ?? 0} />;
  if (!round) return <p className="sub">Loading...</p>;
  if (!table) {
    return <div className="stack">{steps}<h1>Nearly there, {me.name}</h1><p className="sub">Your table will show up here in a moment. If it doesn't, tell a host.</p></div>;
  }

  const timer = left != null && (
    <span className={"timer" + (left === 0 && !paused ? " done" : "") + (paused ? " paused" : "")}>{clock(left)}{paused && <small> paused</small>}</span>
  );
  const head = (label: string) => (
    <div className="row between">
      <span className="label">{label}</span>
      {timer}
    </div>
  );
  const number = <div className="bignum" style={{ color: tableColor(table.number) }}>{table.number}</div>;
  const small = <p className="tableline">Your table: <strong style={{ color: tableColor(table.number) }}>{table.number}</strong></p>;
  const topicCard = round.topic && (
    <div className="card topic">
      <span className="label">This round's topic</span>
      <h2>{round.topic}</h2>
    </div>
  );

  if (event.phase === "lobby") {
    return (
      <div className="stack">
        {steps}
        <h1>You're in, {me.name}</h1>
        <p className="soon" role="status">The event will start soon!</p>
        {head("Round 1 · your table")}
        {number}
        <p className="sub">Grab a coffee and find your table. Keep this page open: it changes by itself when we start, and your table changes each round.</p>
        <Mates table={table} />
      </div>
    );
  }
  if (event.phase === "seating") {
    return (
      <div className="stack">
        {steps}
        {head(`Round ${round.number} of ${event.totalRounds} · your new table`)}
        {number}
        {table.newFaces != null && table.mates.length > 0 && (
          <p className="sub">{table.newFaces === table.mates.length ? "Everyone at this table is new to you." : `${table.newFaces} new ${table.newFaces === 1 ? "face" : "faces"} at this table.`}</p>
        )}
        <Mates table={table} />
        <p className="sub">Short break first: grab a snack and a coffee, then find your new table. The vote opens on this page once everyone is seated.</p>
      </div>
    );
  }
  if (event.phase === "vote" && view.vote) {
    return (
      <div className="stack">
        {steps}
        {head(`Round ${round.number} of ${event.totalRounds} · vote`)}
        {table.moved && <p className="warn">Your table is now {table.number}. We moved a few people so every table is full.</p>}
        <Ballot key={round.number} vote={view.vote} token={token} />
        {small}
      </div>
    );
  }
  if (event.phase === "wheel" || (event.phase === "table" && spin === "spinning")) {
    return (
      <div className="stack">
        {steps}
        {head(`Round ${round.number} of ${event.totalRounds}`)}
        {spin === "done" && round.topic ? topicCard : (
          <div className="card topic">
            <span className="label">{event.wheel !== false && round.spunAt ? "The wheel is turning" : "Voting has closed"}</span>
            <h2>Eyes on the big screen</h2>
            <p className="sub">{event.wheel === false ? "The topic with the most votes is this round's topic." : `The wheel picks one of the room's top ${round.top.length === 3 ? "three" : "topics"}.`}</p>
          </div>
        )}
        {small}
        <Mates table={table} />
      </div>
    );
  }
  if (event.phase === "table") {
    return (
      <div className="stack">
        {steps}
        {head(`Round ${round.number} of ${event.totalRounds} · at your table`)}
        {number}
        {topicCard}
        {table.iAmHost ? (
          <div className="card hostcard">
            <h3>{me.name}, you're hosting this table</h3>
            <ol>
              <li>Kick things off: say who you are and what you do.</li>
              <li>Read the question out and give your own thoughts first.</li>
              <li>Then open it up. No need to go round the table: people say who they are as they join in.</li>
            </ol>
          </div>
        ) : !table.host ? (
          <div className="card hostcard">
            <h3>Who will kick things off?</h3>
            <p className="sub">Nobody at this table is down to host. One of you: say who you are and what you do, read the question out and give your view. Everyone else says who they are as they join in.</p>
          </div>
        ) : null}
        <Mates table={table} />
      </div>
    );
  }
  // room discussion
  return (
    <div className="stack">
      {steps}
      {head("Open discussion with the room")}
      {topicCard}
      {view.rating && <Rating key={round.number} mine={view.rating.mine} token={token} />}
      <p className="sub">
        {round.number < event.totalRounds
          ? `Next up is round ${round.number + 1}, at a new table.`
          : "That was the last round. Stay where you are for the wrap-up."}
      </p>
      {round.number < event.totalRounds && <Topics view={view} token={token} refresh={refresh} />}
    </div>
  );
}

function Mates({ table }: { table: NonNullable<GuestView["table"]> }) {
  return (
    <div>
      <span className="label">With you at table {table.number}</span>
      <div className="chips">
        {table.mates.length
          ? table.mates.map((m) => <span className={"chip" + (m.host ? " hosting" : "")} key={m.name}>{m.name}{m.host ? " · hosting" : ""}</span>)
          : <span className="sub">You're first at the table.</span>}
      </div>
    </div>
  );
}

function Topics({ view, token, refresh }: { view: GuestView; token: string; refresh: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const topics = view.topics;
  if (!topics || (!topics.canSuggest && topics.mine.length === 0)) return null;
  const status = { pending: "waiting for a host to read it", approved: "added to the list", hidden: "not added this time" };
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api("suggest", { token, text });
      setText("");
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card">
      {topics.mine.length > 0 && (
        <ul className="mine">
          {topics.mine.map((t, i) => <li key={i}>"{t.text}" <span className="fine">{status[t.status]}</span></li>)}
        </ul>
      )}
      {topics.canSuggest && (
        <form className="stack tight" onSubmit={send}>
          <label className="label" htmlFor="topic">Suggest a topic for a later round</label>
          <div className="row">
            <input id="topic" value={text} maxLength={120} placeholder="Your question" onChange={(e) => setText(e.target.value)} />
            <button type="submit" disabled={busy || text.trim().length < 5}>Send</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}

function Ballot({ vote, token }: { vote: NonNullable<GuestView["vote"]>; token: string }) {
  // The picks are kept here so a tap shows at once, and saved in the background.
  const [mine, setMine] = useState<string[]>(vote.mine);
  const [error, setError] = useState("");
  const full = mine.length >= vote.max;
  // One save runs at a time and always sends the latest picks, so quick taps
  // cannot overtake each other on the way to the server.
  const want = useRef(vote.mine);
  const saved = useRef(vote.mine);
  const saving = useRef(false);
  async function save() {
    if (saving.current) return;
    saving.current = true;
    try {
      while (want.current !== saved.current) {
        const sending = want.current;
        await api("vote", { token, topicIds: sending });
        saved.current = sending;
      }
    } catch (err) {
      want.current = saved.current;
      setMine(saved.current);
      setError(err instanceof ApiError ? err.message : "That didn't save. Try again.");
    } finally {
      saving.current = false;
    }
  }
  function toggle(id: string) {
    const now = want.current;
    // With one vote each, tapping another topic moves the vote to it.
    const next = now.includes(id) ? now.filter((x) => x !== id) : vote.max === 1 ? [id] : [...now, id];
    if (next.length > vote.max) return;
    want.current = next;
    setMine(next);
    setError("");
    save();
  }
  return (
    <>
      <h1 className="question">What should we talk about?</h1>
      <p className="sub">{vote.max === 1 ? "Pick one." : `Pick up to ${vote.max}. ${mine.length ? `You've picked ${mine.length}.` : ""}`}</p>
      <div className="opts">
        {vote.options.map((o) => {
          const on = mine.includes(o.id);
          return (
            <button type="button" key={o.id} className={"opt pick" + (on ? " mine" : "")} aria-pressed={on} disabled={!on && full && vote.max > 1} onClick={() => toggle(o.id)}>
              <span>{o.text}</span>
              <span className="tick" aria-hidden="true">{on ? "✓" : ""}</span>
            </button>
          );
        })}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="fine">The results are on the big screen, not here. You can change your {vote.max === 1 ? "pick" : "picks"} until the time is up.</p>
    </>
  );
}

function Rating({ mine, token }: { mine: boolean | null; token: string }) {
  const [value, setValue] = useState<boolean | null>(mine);
  async function set(up: boolean) {
    const next = value === up ? null : up;
    setValue(next);
    try {
      await api("rate", { token, up: next });
    } catch {
      setValue(value);
    }
  }
  return (
    <div className="card">
      <span className="label">How was that topic? Optional</span>
      <div className="row thumbs">
        <button type="button" className={value === true ? "primary" : ""} aria-pressed={value === true} onClick={() => set(true)}>👍 Good one</button>
        <button type="button" className={value === false ? "primary" : ""} aria-pressed={value === false} onClick={() => set(false)}>👎 Not for me</button>
      </div>
      <p className="fine">Only the hosts see the totals.</p>
    </div>
  );
}

function Finished({ event, name, token, emails }: { event: EventInfo; name: string; token: string; emails: number }) {
  return (
    <div className="stack">
      <h1>That's a wrap</h1>
      <p className="sub">Thanks for coming, {name}. Stick around for coffee.</p>
      <Keepsake event={event} name={name} token={token} emails={emails} />
      <a className="button big" href="https://claudecapetown.com/join/" target="_blank" rel="noreferrer">Join the community</a>
      {event.feedbackUrl && <a className="button big" href={event.feedbackUrl} target="_blank" rel="noreferrer">Tell us how it went</a>}
      <p className="fine">Your details from today are deleted after the event. The card is made on your phone and is yours to keep.</p>
    </div>
  );
}

/** What a guest has chosen for their card. Kept on the phone, so a refresh does not lose it. */
type CardChoice = {
  name: string;
  sticker: string;
  /** "sticker": the line that goes with the sticker. "pick": one of the offered lines. "own": their own words. */
  mode: "sticker" | "pick" | "own";
  pick: string;
  own: string;
};

function loadChoice(key: string, fallback: CardChoice): CardChoice {
  try {
    const saved = JSON.parse(store(key) ?? "null") as Partial<CardChoice> | null;
    if (!saved || typeof saved !== "object") return fallback;
    return {
      name: typeof saved.name === "string" ? saved.name.slice(0, MAX_CARD_NAME) : fallback.name,
      sticker: STICKER_CHOICES.some((c) => c.name === saved.sticker) ? saved.sticker! : fallback.sticker,
      mode: saved.mode === "pick" || saved.mode === "own" ? saved.mode : "sticker",
      pick: typeof saved.pick === "string" ? saved.pick : "",
      own: typeof saved.own === "string" ? saved.own.slice(0, MAX_CARD_LINE) : "",
    };
  } catch {
    return fallback;
  }
}

function Keepsake({ event, name, token, emails }: { event: EventInfo; name: string; token: string; emails: number }) {
  const key = `tm:${event.code}:card`;
  const [choice, setChoice] = useState<CardChoice>(() => loadChoice(key, { name, sticker: stickerFor(token), mode: "sticker", pick: "", own: "" }));
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [failed, setFailed] = useState(false);
  const eventName = event.name.replace(/ \(practice\)$/, "");
  const line = event.cardLine ?? new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  // The lines on offer: the one that goes with the sticker, then the host's for this event, or a few general ones.
  const stickerLine = LINES[choice.sticker];
  const offered = (event.cardBylines?.length ? event.cardBylines : GENERAL_LINES).filter((l) => l !== stickerLine);
  const mode = choice.mode === "pick" && !offered.includes(choice.pick) ? "sticker" : choice.mode;
  const cardName = choice.name.trim() || name;
  const byline = mode === "own" ? choice.own.trim() || stickerLine : mode === "pick" ? choice.pick : stickerLine;
  const change = (patch: Partial<CardChoice>) => {
    const next = { ...choice, ...patch };
    setChoice(next);
    store(key, JSON.stringify(next));
  };

  useEffect(() => {
    let on = true;
    let made = "";
    // A short wait, so typing a name does not redraw the card on every letter.
    const wait = setTimeout(() => {
      drawCard({ name: cardName, eventName, line, sticker: choice.sticker, byline })
        .then((blob) => {
          if (!on) return;
          made = URL.createObjectURL(blob);
          setUrl(made);
          setFile(new File([blob], "claude-community-card.png", { type: "image/png" }));
        })
        .catch(() => on && setFailed(true));
    }, 150);
    return () => {
      on = false;
      clearTimeout(wait);
      if (made) URL.revokeObjectURL(made);
    };
  }, [cardName, eventName, line, choice.sticker, byline]);

  if (failed) return null;
  const canShare = !!file && !!navigator.canShare?.({ files: [file] });
  const option = (text: string, on: boolean, pick: () => void) => (
    <button type="button" key={text} className={"opt pick" + (on ? " mine" : "")} aria-pressed={on} onClick={pick}>
      <span>{text}</span><span className="tick" aria-hidden="true">{on ? "✓" : ""}</span>
    </button>
  );
  return (
    <div className="keepsake">
      <span className="label">Your card from today</span>
      {url ? <img src={url} width={1080} height={1350} alt={`A card that says ${cardName} was at ${eventName}. ${byline}`} /> : <div className="cardwait">Drawing your card...</div>}
      {url && (
        <div className="row">
          {canShare && (
            <button type="button" className="primary big" onClick={() => navigator.share({ files: [file!], title: eventName }).catch(() => {})}>Share</button>
          )}
          <a className={"button big" + (canShare ? "" : " primary")} href={url} download="claude-community-card.png">Save the picture</a>
        </div>
      )}
      {file && emails > 0 && <EmailCard token={token} file={file} left={emails} />}

      <div className="card cardedit">
        <h2>Make it yours</h2>
        <label className="field"><span className="label">Name on the card</span>
          <input value={choice.name} maxLength={MAX_CARD_NAME} placeholder={name} autoComplete="off" onChange={(e) => change({ name: e.target.value })} />
        </label>
        <fieldset className="field"><legend className="label">Your Clawd</legend>
          <div className="stickers">
            {STICKER_CHOICES.map((s) => (
              <button type="button" key={s.name} className={choice.sticker === s.name ? "mine" : ""} aria-pressed={choice.sticker === s.name} aria-label={s.label} onClick={() => change({ sticker: s.name })}>
                <img src={s.url} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="field"><legend className="label">Your line</legend>
          <div className="opts">
            {option(stickerLine, mode === "sticker", () => change({ mode: "sticker" }))}
            {offered.map((l) => option(l, mode === "pick" && choice.pick === l, () => change({ mode: "pick", pick: l })))}
            {option("Write my own", mode === "own", () => change({ mode: "own" }))}
          </div>
          {mode === "own" && (
            <input value={choice.own} maxLength={MAX_CARD_LINE} placeholder="Your own line" aria-label="Your own line" autoComplete="off" autoFocus onChange={(e) => change({ own: e.target.value })} />
          )}
        </fieldset>
      </div>
    </div>
  );
}

/** Sends the card as drawn to the address the guest signed in with. The address is not kept on the phone or the server. */
function EmailCard({ token, file, left }: { token: string; file: File; left: number }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [remaining, setRemaining] = useState(left);
  // A change to the card after sending brings the button back, to send the new one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the picture is the trigger
  useEffect(() => setSent(false), [file]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
        reader.onerror = () => reject(new Error("unreadable"));
        reader.readAsDataURL(file);
      });
      const out = await api<{ left: number }>("card.email", { token, email, image });
      setRemaining(out.left);
      setSent(true);
      setEmail("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't send the email. Save the picture instead.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p className="sent" role="status">Sent. Your card should be in your inbox in a minute. If it isn't, look in spam.</p>;
  if (remaining <= 0) return null;
  if (!open) return <button type="button" className="big" onClick={() => setOpen(true)}>Email it to me</button>;
  return (
    <form className="card stack tight" onSubmit={send}>
      <label className="label" htmlFor="card-email">Email you signed in with</label>
      <input id="card-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} autoFocus
        value={email} onChange={(e) => setEmail(e.target.value)} aria-describedby="card-email-note" />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="primary big" disabled={busy || !email.trim()}>{busy ? "Sending..." : "Send my card"}</button>
      <p className="fine" id="card-email-note">We send the card as it looks now, once, and we don't keep your address.</p>
    </form>
  );
}
