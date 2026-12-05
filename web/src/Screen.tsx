import { useEffect, useMemo, useState } from "react";
import { api, eventCode, tableColor, type EventInfo, type RoomTable, type RoundInfo } from "./api";
import { BASE } from "./route";
import { clock, useLive, useRefreshAtZero, useSpin, useTimer } from "./useLive";
import { Brand } from "./Brand";
import { Qr } from "./Qr";
import { Slide, SLIDES } from "./slides";
import { Wheel } from "./Wheel";

export { Qr };

export type VoteTally = { options: { id: string; text: string; votes: number }[]; voted: number; of: number };
type RoomView = {
  event: EventInfo;
  guestCount: number;
  topicCount: number;
  tables: RoomTable[];
  round: RoundInfo;
  vote: VoteTally | null;
};

export function joinUrl(code: string) {
  const def = (import.meta.env.VITE_EVENT_CODE as string) || "demo";
  return location.origin + BASE + (code === def ? "" : `?e=${encodeURIComponent(code)}`);
}

export function RoomGrid({ tables }: { tables: RoomTable[] }) {
  // On the big screen the whole room has to fit without scrolling: two rows
  // of tables up to 14, three rows beyond that.
  const n = tables.length;
  const cols = n <= 8 ? Math.min(4, Math.max(2, n)) : Math.ceil(n / (n <= 14 ? 2 : 3));
  return (
    <div className={"room" + (cols > 4 ? " dense" : "")} style={{ "--cols": cols } as React.CSSProperties}>
      {tables.map((t) => (
        <section className="table" key={t.number}>
          <header>
            <span className="badge" style={{ background: tableColor(t.number) }}>{t.number}</span>
            <h3>Table {t.number}</h3>
            <span className="count">{t.guests.length}</span>
          </header>
          <div className="chips">
            {t.guests.map((g, i) => <span className={"chip" + (g.host ? " hosting" : "")} key={`${i}:${g.name}`}>{g.name}{g.host ? <span className="hosttag"> · host</span> : ""}</span>)}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Live vote counts, most votes first. Only for the big screen and the host. */
export function VoteBars({ vote, top = 3 }: { vote: VoteTally; top?: number }) {
  const sorted = [...vote.options].sort((a, b) => b.votes - a.votes);
  const max = Math.max(1, ...sorted.map((o) => o.votes));
  return (
    <div className="opts">
      {sorted.map((o, i) => (
        <div className={"opt static" + (i < top && o.votes > 0 ? " lead" : "")} key={o.id}>
          <i className="bar" style={{ width: (o.votes * 100) / max + "%" }} />
          <span>{o.text}</span>
          <span className="pct">{o.votes}</span>
        </div>
      ))}
    </div>
  );
}

export function Screen() {
  const code = useMemo(eventCode, []);
  const live = useLive<RoomView>(code, () => api("room", { code }), [], { hosts: true });
  const view = live.data;
  const { left, paused, running } = useTimer(view?.event);
  useRefreshAtZero(running, live.refresh);
  const spin = useSpin(view?.round.spunAt, view?.event.serverNow);
  const url = joinUrl(code);

  // A host chooses the slide from the host page. While slides are up, the
  // arrow keys (or a clicker) on this computer also step through them, until
  // a host next picks one.
  const served = view?.event.slide ?? null;
  const [stepped, setStepped] = useState<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a slide chosen by a host always wins over the keys
  useEffect(() => setStepped(null), [served]);
  useEffect(() => {
    if (served == null) return;
    const onKey = (e: KeyboardEvent) => {
      const step = ["ArrowRight", "PageDown", " "].includes(e.key) ? 1 : ["ArrowLeft", "PageUp"].includes(e.key) ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      setStepped((now) => Math.max(0, Math.min(SLIDES.length - 1, (now ?? served) + step)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [served]);
  const slide = served == null ? null : (stepped ?? served);

  if (!view) return <main className="screen"><p className="sub">{live.error ? live.error.message : "Loading..."}</p></main>;
  const { event, round } = view;
  const started = event.phase !== "lobby" && event.phase !== "finished";
  const timed = event.phase === "vote" || event.phase === "table" || event.phase === "room";
  const wheelOn = event.phase === "wheel" || (event.phase === "table" && spin !== "done");
  // The topic stays hidden until the wheel has stopped.
  const topic = spin === "done" ? round.topic : null;
  const header = (
    <header className="row between">
      <div className="stack tight"><Brand /><h1>{event.name}</h1></div>
      <div className="row">
        {started && slide == null && <span className="label">Round {round.number} of {event.totalRounds}</span>}
        {timed && left != null && (
          <span className={"timer huge" + (left === 0 && !paused ? " done" : "") + (paused ? " paused" : "")}>{clock(left)}{paused && <small>paused</small>}</span>
        )}
      </div>
    </header>
  );
  if (slide != null) {
    return (
      <main className="screen slides">
        {header}
        <Slide index={slide} event={event} url={url} />
        {event.practice && <p className="practicetag">Practice event</p>}
        {live.stale && <p className="banner" role="status">Reconnecting...</p>}
      </main>
    );
  }
  return (
    <main className={"screen phase-" + event.phase}>
      {header}

      {event.phase === "lobby" && (
        <div className="lobby">
          <div className="stack center">
            <Qr url={url} />
            <p className="url">{url.replace(/^https?:\/\//, "")}</p>
          </div>
          <div className="stack">
            <h2>Scan to get your table</h2>
            <p className="sub">Sign in with your first name and the email you registered with. Then grab a coffee and find your table.</p>
            <p className="bigcount">{view.guestCount} <span>checked in</span></p>
          </div>
        </div>
      )}

      {event.phase === "seating" && (
        <>
          <div className="stack hero">
            <h2>Short break, then find your new table</h2>
            <p className="sub">Grab a snack and a coffee. Your new table number is on your phone, and table hosts are in coral. The vote opens when you're seated.</p>
          </div>
          <RoomGrid tables={view.tables} />
        </>
      )}

      {event.phase === "vote" && view.vote && (
        <div className={"votescreen" + (view.vote.options.length > 8 ? " many" : "")} style={{ "--rows": Math.ceil(view.vote.options.length / 2) } as React.CSSProperties}>
          <div className="stack">
            <span className="label">Vote on your phone · {event.votesEach === 1 ? "pick one" : `pick up to ${event.votesEach}`}</span>
            <h2 className="question">What should we talk about{round.number === 1 ? " first" : " next"}?</h2>
            <p className="sub">{view.vote.voted} of {view.vote.of} have voted. {event.wheel === false ? "The topic with the most votes wins." : "The top three go on the wheel."}</p>
          </div>
          <VoteBars vote={view.vote} />
        </div>
      )}

      {wheelOn && round.picked && (
        <div className="stack hero center">
          <span className="label">The room has chosen</span>
          <p className="chosen">{round.topic}</p>
          <p className="sub">{event.wheel === false ? "It had the most votes. Tables start in a moment." : "A clear favourite, so no wheel this round."}</p>
        </div>
      )}

      {wheelOn && !round.picked && (
        <Wheel round={round} spin={spin}>
          <h2>{topic ? "This round's topic" : round.spunAt ? "Spinning..." : round.top.length === 3 ? "The top three" : "The top topics"}</h2>
          {topic && <p className="chosen">{topic}</p>}
        </Wheel>
      )}

      {event.phase === "table" && spin === "done" && (
        <div className="stack hero center">
          <span className="label">At your tables</span>
          <p className="chosen">{round.topic}</p>
          <p className="sub">Table hosts: say who you are, read the question out and give your view first. The room comes back together when the timer ends.</p>
        </div>
      )}

      {event.phase === "room" && (
        <div className="stack hero center">
          <span className="label">Open discussion</span>
          <p className="chosen">{round.topic}</p>
          <p className="sub">Hands up to share what your table said. You can rate the topic on your phone.</p>
        </div>
      )}

      {event.phase === "finished" && (
        <div className="stack center finish">
          <h2>That's a wrap. Thanks for coming.</h2>
          <p className="sub">Your card from today is on your phone. Join us at claudecapetown.com/join</p>
        </div>
      )}

      {started && !wheelOn && (
        <aside className="corner"><Qr url={url} size={96} /><span>Just arrived? Scan to join.</span></aside>
      )}
      {event.practice && <p className="practicetag">Practice event</p>}
      {live.stale && <p className="banner" role="status">Reconnecting...</p>}
    </main>
  );
}
