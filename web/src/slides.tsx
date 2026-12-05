// The slides a host can put on the big screen: a welcome set that explains
// how the morning works, and a wrap-up set. A host chooses the slide from the
// host page. The event carries on underneath and phones are not affected.
import type { EventInfo } from "./api";
import { Qr } from "./Qr";
import daniel from "./assets/hosts/daniel.jpg";
import tessa from "./assets/hosts/tessa.jpg";

const STICKERS = import.meta.glob<string>("./assets/stickers/*.png", { eager: true, query: "?url", import: "default" });
const sticker = (name: string) => STICKERS[`./assets/stickers/${name}.png`] ?? "";

/** In the order they are shown. The host page lists them by set and title. */
export const SLIDES = [
  { id: "welcome", set: "Welcome", title: "Welcome" },
  { id: "community", set: "Welcome", title: "Who we are" },
  { id: "morning", set: "Welcome", title: "This morning" },
  { id: "round", set: "Welcome", title: "How a round works" },
  { id: "phone", set: "Welcome", title: "Your phone is your guide" },
  { id: "hosts", set: "Welcome", title: "Table hosts" },
  { id: "talk", set: "Welcome", title: "A good conversation" },
  { id: "ready", set: "Welcome", title: "Phones out" },
  { id: "break", set: "Any time", title: "Short break" },
  // Finishing the event puts this one up: keep WRAP_UP_SLIDE in the function's app.ts on its index.
  { id: "qa", set: "Wrap-up", title: "Ask us anything" },
  { id: "photo", set: "Wrap-up", title: "Group photo" },
  { id: "join", set: "Wrap-up", title: "Stay in touch" },
  { id: "thanks", set: "Wrap-up", title: "Thank you" },
] as const;

const JOIN = "https://claudecapetown.com/join/";

function Art({ name, className = "" }: { name: string; className?: string }) {
  return <img className={"art " + className} src={sticker(name)} alt="" />;
}

/** Text that comes in one line after another. */
function Rise({ i, children, className = "" }: { i: number; children: React.ReactNode; className?: string }) {
  return <div className={"rise " + className} style={{ "--i": i } as React.CSSProperties}>{children}</div>;
}

const minutes = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return seconds < 90 ? `${seconds < 60 ? seconds + " seconds" : "1 minute"}` : `${m} minutes`;
};

export function Slide({ index, event, url }: { index: number; event: EventInfo; url: string }) {
  const slide = SLIDES[Math.max(0, Math.min(SLIDES.length - 1, index))];
  const name = event.name.replace(/ \(practice\)$/, "");
  const rounds = event.totalRounds;
  let body: React.ReactNode;
  switch (slide.id) {
    case "welcome":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Welcome to</span></Rise>
            <Rise i={1}><h2 className="mega">{name}</h2></Rise>
            {event.cardLine && <Rise i={2}><p className="lead">{event.cardLine}</p></Rise>}
            <Rise i={3}><p className="sub">Scan the code and sign in with your first name and the email you registered with. Then grab a coffee and find your table. We'll start soon.</p></Rise>
          </div>
          <div className="stack center scanhere">
            <Qr url={url} size={320} />
            <strong>Scan to get your table</strong>
            <span className="url">{url.replace(/^https?:\/\//, "")}</span>
          </div>
        </div>
      );
      break;
    case "community":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Who we are</span></Rise>
            <Rise i={1}><h2 className="big">A volunteer community of Claude enthusiasts</h2></Rise>
            <Rise i={2}><p className="lead">Run by Daniel and Tessa, the Claude ambassadors in Cape Town.</p></Rise>
            <Rise i={3}><p className="sub">Free, friendly and open to everyone. We're a community group, so we don't speak for Anthropic.</p></Rise>
          </div>
          <div className="faces">
            {[
              { img: daniel, name: "Daniel", role: "Senior SysDev @ JUMO" },
              { img: tessa, name: "Tessa", role: "AI Enablement Lead @ Origami" },
            ].map((h, i) => (
              <figure className="face" key={h.name} style={{ "--i": i } as React.CSSProperties}>
                <img src={h.img} alt={h.name} />
                <figcaption><strong>{h.name}</strong><span>{h.role}</span></figcaption>
              </figure>
            ))}
          </div>
        </div>
      );
      break;
    case "morning":
      body = (
        <div className="stack wide">
          <Rise i={0}><span className="label">This morning</span></Rise>
          <Rise i={1}><h2 className="big">{rounds === 3 ? "Three" : rounds} rounds, {rounds === 3 ? "three" : rounds} tables, a room full of new people</h2></Rise>
          <ol className="timeline">
            {[
              ["Welcome", "How it all works"],
              ...Array.from({ length: rounds }, (_, i) => [`Round ${i + 1}`, i === 0 ? "Your first table, and a topic the room votes for" : "Snack and coffee break, then a new table and topic"]),
              ["Ask us anything", "Questions for the ambassadors"],
              ["Photo and coffee", "Stay and chat"],
            ].map(([title, text], i) => (
              <li key={title} style={{ "--i": i } as React.CSSProperties}>
                <i aria-hidden="true" />
                <strong>{title}</strong>
                <span>{text}</span>
              </li>
            ))}
          </ol>
        </div>
      );
      break;
    case "round":
      body = (
        <div className="stack wide">
          <Rise i={0}><span className="label">How a round works</span></Rise>
          <Rise i={1}><h2 className="big">{event.wheel === false ? "Vote, talk, share, snack" : "Vote, spin, talk, share"}</h2></Rise>
          <ol className="roundsteps">
            <li style={{ "--i": 0 } as React.CSSProperties}>
              <div className="icon bars" aria-hidden="true"><i /><i /><i /></div>
              <strong>1. Vote</strong>
              <span>{event.votesEach === 1 ? "Pick one topic" : `Pick up to ${event.votesEach} topics`} on your phone. You get {minutes(event.voteSeconds)}.{event.wheel === false ? " The most votes wins." : ""}</span>
            </li>
            {event.wheel !== false && (
              <li style={{ "--i": 1 } as React.CSSProperties}>
                <div className="icon miniwheel" aria-hidden="true" />
                <strong>2. Spin</strong>
                <span>The top three go on the wheel. It picks one for the whole room.</span>
              </li>
            )}
            <li style={{ "--i": event.wheel === false ? 1 : 2 } as React.CSSProperties}>
              <div className="icon seats" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
              <strong>{event.wheel === false ? 2 : 3}. Talk</strong>
              <span>{event.roundMinutes} minutes at your table, with a table host to get things going.</span>
            </li>
            <li style={{ "--i": event.wheel === false ? 2 : 3 } as React.CSSProperties}>
              <div className="icon bubbles" aria-hidden="true"><i /><i /><i /></div>
              <strong>{event.wheel === false ? 3 : 4}. Share</strong>
              <span>{event.roomMinutes} minutes with the whole room.{event.wheel === false ? "" : " Then a new table."}</span>
            </li>
            {event.wheel === false && (
              <li style={{ "--i": 3 } as React.CSSProperties}>
                <img className="icon stepart" src={sticker("coffee")} alt="" />
                <strong>4. Snack</strong>
                <span>A short break for snacks and coffee. Then find your new table.</span>
              </li>
            )}
          </ol>
        </div>
      );
      break;
    case "phone":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Your phone is your guide</span></Rise>
            <Rise i={1}><h2 className="big">Your table number is on your phone, and it changes every round</h2></Rise>
            <Rise i={2}><p className="lead">Keep the page open. It moves on by itself.</p></Rise>
            <Rise i={3}><p className="sub">Closed it by mistake? Scan again and sign in with the same name and email. You'll be right back where you were.</p></Rise>
          </div>
          <div className="stack center">
            <div className="phone" aria-hidden="true">
              <span>Your table</span>
              <b className="flip"><i>4</i><i>11</i><i>7</i></b>
            </div>
            <div className="row scan"><Qr url={url} size={110} /><span>Not signed in yet?<br />Scan here.</span></div>
          </div>
        </div>
      );
      break;
    case "hosts":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Table hosts</span></Rise>
            <Rise i={1}><h2 className="big">Every table has a host to get it started</h2></Rise>
            <Rise i={2}><p className="lead">Your phone tells you if it's you this round.</p></Rise>
            <ul className="points">
              <Rise i={3}><li>Say who you are and what you do.</li></Rise>
              <Rise i={4}><li>Read the question out and give your own thoughts first.</li></Rise>
              <Rise i={5}><li>Then open it up. Everyone says who they are as they join in.</li></Rise>
            </ul>
          </div>
          <Art name="headphones" className="hero-art" />
        </div>
      );
      break;
    case "talk":
      body = (
        <div className="stack wide">
          <Rise i={0}><span className="label">A good conversation</span></Rise>
          <Rise i={1}><h2 className="big">There are no experts' tables here</h2></Rise>
          <div className="cards3">
            <Rise i={2} className="card"><Art name="magnifier" /><strong>Be curious</strong><span>Ask the question you think is too basic. Someone else is wondering too.</span></Rise>
            <Rise i={3} className="card"><Art name="lightbulb" /><strong>Share what you've tried</strong><span>What worked, and what really did not. Both are useful.</span></Rise>
            <Rise i={4} className="card"><Art name="happy" /><strong>Leave room</strong><span>If you've said a lot, ask someone who hasn't.</span></Rise>
          </div>
        </div>
      );
      break;
    case "ready":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Here we go</span></Rise>
            <Rise i={1}><h2 className="mega">Phones out</h2></Rise>
            <Rise i={2}><p className="lead">The first vote opens on your phone in a moment.</p></Rise>
            <Rise i={3}><div className="row scan"><Qr url={url} size={110} /><span>Not signed in yet?<br />Scan here.</span></div></Rise>
          </div>
          {event.wheel === false ? <Art name="wand" className="hero-art" /> : <div className="bigwheel" aria-hidden="true"><div className="miniwheel" /><span /></div>}
        </div>
      );
      break;
    case "break":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Short break</span></Rise>
            <Rise i={1}><h2 className="mega">Back in a few minutes</h2></Rise>
            <Rise i={2}><p className="lead">Top up your coffee. Your table is still on your phone.</p></Rise>
          </div>
          <Art name="vibing" className="hero-art" />
        </div>
      );
      break;
    case "qa":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Questions and answers</span></Rise>
            <Rise i={1}><h2 className="mega">Ask us anything</h2></Rise>
            <Rise i={2}><p className="lead">About Claude, the community, or what you heard at your tables today.</p></Rise>
            <Rise i={3}><p className="sub">Hands up, and we'll bring you the mic.</p></Rise>
          </div>
          <Art name="magnifier" className="hero-art" />
        </div>
      );
      break;
    case "photo":
      body = (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Group photo</span></Rise>
            <Rise i={1}><h2 className="mega">Everyone in</h2></Rise>
            <Rise i={2}><p className="lead">Come to the front, squeeze up, and say "Claude".</p></Rise>
            <Rise i={3}><p className="sub">Rather not be in it? No problem at all, just step to the side.</p></Rise>
          </div>
          <div className="flashbox"><Art name="shiny" className="hero-art" /><i aria-hidden="true" /></div>
        </div>
      );
      break;
    case "join": {
      // An event can carry its own links (a WhatsApp group, a Discord): each gets a code to scan.
      const links = event.joinLinks ?? [];
      body = links.length ? (
        <div className="slidegrid scanning">
          <div className="stack">
            <Rise i={0}><span className="label">Stay in touch</span></Rise>
            <Rise i={1}><h2 className="big">Keep the conversation going</h2></Rise>
            <Rise i={2}><p className="lead">Scan to join. Everything else is at claudecapetown.com/join</p></Rise>
            <Rise i={3}><p className="sub">Want to help run the next one, give a talk or offer a room? Come and find one of us.</p></Rise>
          </div>
          <div className="scans">
            {links.map((l, i) => (
              <figure className="scanme" key={l.url} style={{ "--i": i } as React.CSSProperties}>
                <Qr url={l.url} size={300} />
                <figcaption><strong>{l.label}</strong>{l.note && <span>{l.note}</span>}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      ) : (
        <div className="slidegrid">
          <div className="stack">
            <Rise i={0}><span className="label">Stay in touch</span></Rise>
            <Rise i={1}><h2 className="big">Keep the conversation going</h2></Rise>
            <Rise i={2}><p className="lead">claudecapetown.com/join</p></Rise>
            <Rise i={3}><div className="chips"><span className="chip">Discord</span><span className="chip">WhatsApp</span><span className="chip">LinkedIn</span><span className="chip">Next events</span></div></Rise>
            <Rise i={4}><p className="sub">Want to help run the next one, give a talk or offer a room? Come and find one of us.</p></Rise>
          </div>
          <div className="stack center"><Qr url={JOIN} size={300} /></div>
        </div>
      );
      break;
    }
    default:
      body = (
        <div className="stack center wide">
          <div className="artrow" aria-hidden="true">
            {["skateboard", "coffee", "heart", "wand", "vibing"].map((n, i) => <img key={n} className="art" src={sticker(n)} alt="" style={{ "--i": i } as React.CSSProperties} />)}
          </div>
          <Rise i={1}><h2 className="mega">Thank you</h2></Rise>
          <Rise i={2}><p className="lead">For coming, for hosting tables, and for the conversations.</p></Rise>
          <Rise i={3}><p className="sub">Your card from today is on your phone once we wrap up. The coffee is still on.</p></Rise>
        </div>
      );
  }
  return (
    // The key restarts the entrance animations on every change of slide.
    <section className={"slide slide-" + slide.id} key={slide.id} aria-label={slide.title}>
      <div className="blobs" aria-hidden="true"><i /><i /><i /></div>
      {body}
      <p className="slidecount">{index + 1} / {SLIDES.length}</p>
    </section>
  );
}
