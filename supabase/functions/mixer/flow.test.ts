import { expect, test } from "bun:test";
import { ApiError, dispatch, hostEmailHash, pinHash, setMailer } from "./app.ts";
import { type CardMail, cardMessage } from "./mail.ts";
import { FakeDb } from "./fakedb.ts";
import { type Call, runDrills, runEvent } from "./scenario.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

async function setUp(code: string, pin: string, email: string) {
  const db = new FakeDb();
  await db.from("events").insert({ code, name: "Test event", host_pin_hash: await pinHash(code, pin) });
  await db.from("hosts").insert({ email_hash: await hostEmailHash(email), label: "Test host" });
  const call: Call = async (action, body = {}) => {
    try {
      // Through JSON, as over the network.
      return JSON.parse(JSON.stringify(await dispatch(db as Any, JSON.parse(JSON.stringify({ action, ...body })))));
    } catch (e) {
      if (e instanceof ApiError) throw Object.assign(new Error(`${action}: ${e.code} ${e.message}`), { code: e.code });
      throw e;
    }
  };
  // Moves the running timer, the way waiting would.
  const jump = (secondsLeft: number) => {
    for (const ev of db.data.events) {
      if (ev.round_ends_at) ev.round_ends_at = new Date(Date.now() + (secondsLeft > 0 ? secondsLeft * 1000 : -1000)).toISOString();
    }
    return Promise.resolve();
  };
  return { db, call, jump };
}

test("a whole event for 70 guests, from doors open to the wipe", async () => {
  const { db, call, jump } = await setUp("test", "1234", "host@example.com");
  const lines: string[] = [];
  await runEvent({ call, code: "test", pin: "1234", email: "host@example.com", guests: 70, jump, log: (l) => lines.push(l) });
  expect(lines.length).toBeGreaterThan(60);
  // Nothing readable is kept: no address anywhere in what was stored.
  expect(JSON.stringify(db.data)).not.toContain("@example.com");
}, 60_000);

test("a smaller room works too", async () => {
  const { call, jump } = await setUp("small", "1234", "host@example.com");
  await runEvent({ call, code: "small", pin: "1234", email: "host@example.com", guests: 23, jump });
}, 60_000);

test("pretend guests vote and rate by themselves in a practice event", async () => {
  const { call, jump } = await setUp("real", "1234", "host@example.com");
  const auth = { pin: "1234", email: "host@example.com" };
  await call("host.setup", { code: "real", ...auth, tableCount: 8 });
  for (const group of [1, 2, 3]) {
    for (const n of [1, 2, 3, 4]) await call("host.addTopic", { code: "real", ...auth, group, text: `Topic ${group}.${n}` });
  }
  const { practiceCode } = await call("host.practice", { code: "real", ...auth, guests: 24 });
  const host = (action: string, body = {}) => call("host." + action, { code: practiceCode, ...auth, ...body });
  let state = await host("state");
  expect(state.topics.filter((t: Any) => t.status === "pending").length).toBeGreaterThan(0);
  state = await host("advance", { fromPhase: "lobby", fromRound: 0 });
  expect(state.vote.voted).toBe(0);
  await jump(2); // nearly out of time, so most have voted by now
  state = await host("state");
  expect(state.vote.voted).toBeGreaterThan(15);
  await jump(0);
  state = await host("state");
  expect(state.event.phase).toBe("wheel");
  expect(state.round.top.length).toBe(3);
  state = await host("spin");
  state = await host("advance", { fromPhase: "wheel", fromRound: 1 });
  state = await host("advance", { fromPhase: "table", fromRound: 1 });
  await jump(2);
  state = await host("state");
  expect(state.results[0].up + state.results[0].down).toBeGreaterThan(15);
  // a real person can join the practice event next to the pretend ones
  const me = await call("join", { code: practiceCode, name: "Dan" });
  expect((await call("view", { token: me.token })).table.number).toBeGreaterThan(0);
});

test("the automatic delete date can be set, changed and turned off", async () => {
  const { db, call } = await setUp("ttl", "1234", "host@example.com");
  const host = (action: string, body = {}) => call("host." + action, { code: "ttl", pin: "1234", email: "host@example.com", ...body });
  const soon = new Date(Date.now() + 3 * 86400_000).toISOString();
  let state = await host("setup", { purgeAt: soon });
  expect(state.purgeAt).toBe(soon);
  expect(db.data.events[0].purge_at).toBe(soon);
  // Other settings leave the date alone.
  state = await host("setup", { tableCount: 5 });
  expect(state.purgeAt).toBe(soon);
  await expect(host("setup", { purgeAt: new Date(Date.now() - 1000).toISOString() })).rejects.toThrow("future");
  await expect(host("setup", { purgeAt: "soon" })).rejects.toThrow("Pick a date");
  state = await host("setup", { purgeAt: null });
  expect(state.purgeAt).toBeNull();
  // Deleting by hand leaves nothing for the automatic delete to do.
  await host("setup", { purgeAt: soon });
  state = await host("wipe", { confirm: "DELETE" });
  expect(state.purgeAt).toBeNull();
});

test("a host can pause the timer, go back, skip the wheel, end early and show slides", async () => {
  const { db, call, jump } = await setUp("ctl", "1234", "host@example.com");
  const host = (action: string, body = {}) => call("host." + action, { code: "ctl", pin: "1234", email: "host@example.com", ...body });
  await host("setup", { tableCount: 4, voteSeconds: 60, roundMinutes: 20, roomMinutes: 10 });
  for (const group of [1, 2, 3]) {
    for (const n of [1, 2, 3, 4]) await host("addTopic", { group, text: `Topic ${group}.${n}` });
  }
  const tokens: string[] = [];
  for (let i = 0; i < 14; i++) tokens.push((await call("join", { code: "ctl", name: `Guest ${i + 1}` })).token);
  await expect(host("back", { fromPhase: "lobby", fromRound: 0 })).rejects.toThrow("first step");
  await expect(host("timer", { op: "pause" })).rejects.toThrow("no timer");
  await expect(host("finish")).rejects.toThrow("hasn't started");

  // ----- slides: any step, and they never move the event -----
  let state = await host("slide", { index: 2 });
  expect(state.event.slide).toBe(2);
  expect((await call("room", { code: "ctl" })).event.slide).toBe(2);
  expect(state.event.phase).toBe("lobby");
  await expect(host("slide", { index: 999 })).rejects.toThrow("slide");
  state = await host("slide", { index: null });
  expect(state.event.slide).toBeNull();
  // A slide left up gives way when the host presses the next step.
  await host("slide", { index: 7 });

  // ----- pausing the vote -----
  state = await host("advance", { fromPhase: "lobby", fromRound: 0 });
  expect(state.event.slide).toBeNull();
  const ballot = (await call("view", { token: tokens[0] })).vote.options;
  await call("vote", { token: tokens[0], topicIds: [ballot[1].id] });
  await call("vote", { token: tokens[1], topicIds: [ballot[1].id, ballot[2].id] });
  await call("vote", { token: tokens[2], topicIds: [ballot[1].id] });
  await jump(40);
  state = await host("timer", { op: "pause" });
  expect(state.event.endsAt).toBeNull();
  expect(state.event.pausedLeft).toBeGreaterThan(37);
  expect(state.event.pausedLeft).toBeLessThanOrEqual(40);
  expect((await call("view", { token: tokens[0] })).event.pausedLeft).toBe(state.event.pausedLeft);
  // A paused vote stays open however long the room takes, and guests can still vote.
  await call("vote", { token: tokens[3], topicIds: [ballot[0].id] });
  expect((await host("state")).event.phase).toBe("vote");
  state = await host("timer", { op: "add", seconds: 60 });
  expect(state.event.pausedLeft).toBeGreaterThan(97);
  state = await host("timer", { op: "restart" });
  expect(state.event.pausedLeft).toBe(60);
  state = await host("timer", { op: "resume" });
  expect(state.event.pausedLeft).toBeNull();
  expect(new Date(state.event.endsAt).getTime() - Date.now()).toBeGreaterThan(55_000);
  // The older button still works.
  state = await host("addTime", { seconds: 60 });
  expect(new Date(state.event.endsAt).getTime() - Date.now()).toBeGreaterThan(115_000);

  // ----- back from the vote, and in again: nobody's picks are lost -----
  state = await host("back", { fromPhase: "vote", fromRound: 1 });
  expect(state.event.phase).toBe("lobby");
  expect(state.event.round).toBe(0);
  expect((await call("view", { token: tokens[0] })).table.number).toBeGreaterThan(0);
  state = await host("advance", { fromPhase: "lobby", fromRound: 0 });
  expect(state.vote.voted).toBe(4);
  expect((await call("view", { token: tokens[1] })).vote.mine.length).toBe(2);

  // ----- close the vote, reopen it, close it again -----
  state = await host("advance", { fromPhase: "vote", fromRound: 1 });
  expect(state.round.top[0].id).toBe(ballot[1].id);
  state = await host("spin");
  expect(state.round.topic).toBeTruthy();
  state = await host("back", { fromPhase: "wheel", fromRound: 1 });
  expect(state.event.phase).toBe("vote");
  expect(state.round.topic).toBeNull();
  expect(state.vote.voted).toBe(4);
  for (const t of tokens.slice(4, 9)) await call("vote", { token: t, topicIds: [ballot[3].id] });

  // ----- skip the wheel straight from the vote: the leader wins -----
  state = await host("pickTopic");
  expect(state.event.phase).toBe("wheel");
  expect(state.round.top[0].id).toBe(ballot[3].id);
  expect(state.round.topicId).toBe(ballot[3].id);
  expect(state.round.picked).toBe(true);
  // No phone waits for a wheel that is not turning.
  expect(Date.now() - new Date(state.round.spunAt).getTime()).toBeGreaterThan(30_000);
  // The host can name another of the top three, but nothing from outside them.
  state = await host("pickTopic", { topicId: state.round.top[1].id });
  expect(state.round.topicId).toBe(state.round.top[1].id);
  const outsider = ballot.find((b: Any) => !state.round.top.some((t: Any) => t.id === b.id));
  await expect(host("pickTopic", { topicId: outsider.id })).rejects.toThrow("top topics");
  // Or clear the choice and spin after all.
  state = await host("respin");
  expect(state.round.topic).toBeNull();
  expect(state.round.picked).toBe(false);
  await expect(host("advance", { fromPhase: "wheel", fromRound: 1 })).rejects.toThrow("Spin");
  state = await host("spin");
  const topic = state.round.topic;
  expect(topic).toBeTruthy();

  // ----- table discussion: pause across the deadline, back and forward -----
  state = await host("advance", { fromPhase: "wheel", fromRound: 1 });
  state = await host("timer", { op: "pause" });
  const held = state.event.pausedLeft;
  expect(held).toBeGreaterThan(19 * 60);
  await jump(0); // no running timer to move, so this changes nothing
  expect((await call("view", { token: tokens[0] })).event.phase).toBe("table");
  state = await host("back", { fromPhase: "table", fromRound: 1 });
  expect(state.event.phase).toBe("wheel");
  expect(state.event.pausedLeft).toBeNull();
  expect(state.round.topic).toBe(topic);
  state = await host("advance", { fromPhase: "wheel", fromRound: 1 });
  expect(state.event.pausedLeft).toBeNull();
  expect(state.event.endsAt).toBeTruthy();
  // The timer running out while a host reaches for pause: the event moves on, and the press says so.
  await jump(0);
  await expect(host("timer", { op: "pause" })).rejects.toThrow("moved on");
  state = await host("state");
  expect(state.event.phase).toBe("room");

  // ----- room discussion: back to the tables keeps the ratings -----
  await call("rate", { token: tokens[0], up: true });
  state = await host("back", { fromPhase: "room", fromRound: 1 });
  expect(state.event.phase).toBe("table");
  state = await host("advance", { fromPhase: "table", fromRound: 1 });
  expect(state.results[0].up).toBe(1);

  // ----- new tables, back to the room, forward again -----
  state = await host("advance", { fromPhase: "room", fromRound: 1 });
  expect(state.event.phase).toBe("seating");
  const tablesBefore = JSON.stringify(state.room);
  state = await host("back", { fromPhase: "seating", fromRound: 2 });
  expect(state.event.phase).toBe("room");
  expect(state.event.round).toBe(1);
  expect(state.round.topic).toBe(topic);
  state = await host("advance", { fromPhase: "room", fromRound: 1 });
  expect(state.event.round).toBe(2);
  expect(JSON.stringify(state.room)).toBe(tablesBefore);
  // A press meant for a step that has gone is refused, in both directions.
  await expect(host("back", { fromPhase: "room", fromRound: 1 })).rejects.toThrow("moved on");

  // ----- ending early, and changing your mind -----
  state = await host("advance", { fromPhase: "seating", fromRound: 2 });
  state = await host("finish");
  expect(state.event.phase).toBe("finished");
  // Finishing puts the first wrap-up slide on the big screen; going back takes it down.
  expect(state.event.slide).toBe(9);
  expect((await call("view", { token: tokens[0] })).event.phase).toBe("finished");
  state = await host("back", { fromPhase: "finished", fromRound: 2 });
  expect(state.event.phase).toBe("room");
  expect(state.event.slide).toBeNull();
  expect(state.event.round).toBe(2);
  state = await host("back", { fromPhase: "room", fromRound: 2 });
  state = await host("back", { fromPhase: "table", fromRound: 2 });
  state = await host("back", { fromPhase: "wheel", fromRound: 2 });
  expect(state.event.phase).toBe("vote");
  expect(db.data.rounds.filter((r) => r.round === 2).length).toBe(0);

  // A reset clears a slide and a paused timer along with everything else.
  await host("slide", { index: 1 });
  await host("timer", { op: "pause" });
  state = await host("reset", { confirm: "RESET" });
  expect(state.event.slide).toBeNull();
  expect(state.event.pausedLeft).toBeNull();
});

test("the awkward morning: a full room, no votes, ties, two hosts at once, people coming and going", async () => {
  const { call, jump } = await setUp("drill", "1234", "host@example.com");
  const lines: string[] = [];
  try {
    const { notes } = await runDrills({ call, code: "drill", pin: "1234", email: "host@example.com", guests: 90, jump, log: (l) => lines.push(l) });
    expect(notes.length).toBeGreaterThan(0);
  } catch (e) {
    console.log(lines.slice(-6).join("\n"));
    throw e;
  }
  expect(lines.filter((l) => l.startsWith("ok")).length).toBeGreaterThan(50);
});

test("with the wheel off and one vote each, the top vote is the topic as soon as voting closes", async () => {
  const { call, jump } = await setUp("nw", "1234", "host@example.com");
  const host = (action: string, body = {}) => call("host." + action, { code: "nw", pin: "1234", email: "host@example.com", ...body });
  let state = await host("setup", { tableCount: 3, voteSeconds: 60, votesEach: 1, wheel: false });
  expect(state.event.wheel).toBe(false);
  for (const group of [1, 2, 3]) {
    for (const n of [1, 2, 3, 4]) await host("addTopic", { group, text: `Topic ${group}.${n}` });
  }
  const tokens: string[] = [];
  for (let i = 0; i < 12; i++) tokens.push((await call("join", { code: "nw", name: `Guest ${i + 1}` })).token);

  // One vote each: a second pick is refused, and a changed mind replaces the first.
  state = await host("advance", { fromPhase: "lobby", fromRound: 0 });
  const ballot = (await call("view", { token: tokens[0] })).vote;
  expect(ballot.max).toBe(1);
  await expect(call("vote", { token: tokens[0], topicIds: [ballot.options[0].id, ballot.options[1].id] })).rejects.toThrow();
  await call("vote", { token: tokens[0], topicIds: [ballot.options[0].id] });
  await call("vote", { token: tokens[0], topicIds: [ballot.options[2].id] });
  for (const t of tokens.slice(1, 7)) await call("vote", { token: t, topicIds: [ballot.options[2].id] });
  for (const t of tokens.slice(7, 10)) await call("vote", { token: t, topicIds: [ballot.options[1].id] });

  // The host ends the vote: the topic is set with no spin, and the tables can start.
  state = await host("advance", { fromPhase: "vote", fromRound: 1 });
  expect(state.event.phase).toBe("wheel");
  expect(state.round.topic).toBe("Topic 1.3");
  expect(state.round.picked).toBe(true);
  expect(state.round.top[0].votes).toBe(7);
  expect((await call("view", { token: tokens[3] })).round.topic).toBe("Topic 1.3");
  expect((await call("room", { code: "nw" })).round.topic).toBe("Topic 1.3");
  // The host can still swap to another of the top three.
  state = await host("pickTopic", { topicId: state.round.top[1].id });
  expect(state.round.topic).toBe("Topic 1.2");
  // Back to the vote and forward again counts afresh.
  state = await host("back", { fromPhase: "wheel", fromRound: 1 });
  expect(state.event.phase).toBe("vote");
  expect(state.round.topic).toBeNull();
  state = await host("advance", { fromPhase: "vote", fromRound: 1 });
  expect(state.round.topic).toBe("Topic 1.3");
  state = await host("advance", { fromPhase: "wheel", fromRound: 1 });
  expect(state.event.phase).toBe("table");

  // Round 2: the vote runs out by itself and a guest's phone finds the topic chosen.
  await host("advance", { fromPhase: "table", fromRound: 1 });
  await host("advance", { fromPhase: "room", fromRound: 1 });
  state = await host("advance", { fromPhase: "seating", fromRound: 2 });
  const second = (await call("view", { token: tokens[0] })).vote.options;
  await call("vote", { token: tokens[5], topicIds: [second[3].id] });
  await jump(0);
  const seen = await call("view", { token: tokens[2] });
  expect(seen.event.phase).toBe("wheel");
  expect(seen.round.topic).toBe("Topic 2.4");
  // Nobody voting still gives a topic.
  state = await host("advance", { fromPhase: "wheel", fromRound: 2 });
  await host("advance", { fromPhase: "table", fromRound: 2 });
  await host("advance", { fromPhase: "room", fromRound: 2 });
  await host("advance", { fromPhase: "seating", fromRound: 3 });
  state = await host("advance", { fromPhase: "vote", fromRound: 3 });
  expect(state.round.topic).toMatch(/^Topic 3\./);
});

test("an event's own join links come back with it, and only https ones are kept", async () => {
  const { call } = await setUp("jl", "1234", "host@example.com");
  const host = (action: string, body = {}) => call("host." + action, { code: "jl", pin: "1234", email: "host@example.com", ...body });
  let state = await host("setup", {});
  expect(state.event.joinLinks).toEqual([]);
  state = await host("setup", {
    joinLinks: [
      { label: "WhatsApp", note: "Announcements", url: "https://chat.example.com/abc" },
      { label: "Discord", note: "Discussion", url: "https://discord.example.com/xyz" },
      { label: "Nope", url: "javascript:alert(1)" },
      { url: "https://example.com/no-label" },
    ],
  });
  expect(state.event.joinLinks).toEqual([
    { label: "WhatsApp", note: "Announcements", url: "https://chat.example.com/abc" },
    { label: "Discord", note: "Discussion", url: "https://discord.example.com/xyz" },
  ]);
});

test("a guest can have their card emailed, only to the address they signed in with", async () => {
  const { db, call } = await setUp("mail", "1234", "host@example.com");
  const host = (action: string, body = {}) => call("host." + action, { code: "mail", pin: "1234", email: "host@example.com", ...body });
  const png = "iVBORw0KGgo" + "A".repeat(200);
  const sent: CardMail[] = [];
  let failing = false;
  setMailer((mail) => {
    if (failing) return Promise.reject(new Error("email service answered 500"));
    sent.push(mail);
    return Promise.resolve();
  });
  try {
    // The host offers a few lines for the card. Blank and repeated lines are dropped.
    let state = await host("setup", { tableCount: 2, cardBylines: ["  Met the Mother City's builders ", "", "Met the Mother City's builders", "x".repeat(90)] });
    expect(state.event.cardBylines).toEqual(["Met the Mother City's builders", "x".repeat(60)]);
    state = await host("setup", { cardBylines: Array.from({ length: 9 }, (_, i) => `Line ${i}`) });
    expect(state.event.cardBylines.length).toBe(6);

    await host("setSignups", { rows: [{ email: "sam@example.com", firstName: "Sam" }] });
    const sam = await call("join", { code: "mail", name: "Sam", email: "sam@example.com" });
    const send = (body = {}) => call("card.email", { token: sam.token, email: "Sam@Example.com ", image: png, ...body });

    await expect(send()).rejects.toThrow("too_soon");
    db.data.events[0].phase = "finished";
    let view = await call("view", { token: sam.token });
    expect(view.me.cardEmails).toBe(3);
    expect(view.event.cardBylines.length).toBe(6);

    // Not to anyone else, and not anything but a picture of the card.
    await expect(send({ email: "someone.else@example.com" })).rejects.toThrow("email_mismatch");
    await expect(send({ email: "not an address" })).rejects.toThrow("bad_email");
    await expect(send({ image: "PGh0bWw+" + "A".repeat(200) })).rejects.toThrow("bad_image");
    await expect(send({ image: png + "A".repeat(2_000_000) })).rejects.toThrow("bad_image");
    expect(sent.length).toBe(0);

    // A send that fails is not counted.
    failing = true;
    await expect(send()).rejects.toThrow("send_failed");
    failing = false;
    expect((await call("view", { token: sam.token })).me.cardEmails).toBe(3);

    expect(await send()).toEqual({ sent: true, left: 2 });
    expect(sent[0]).toEqual({ to: "sam@example.com", name: "Sam", eventName: "Test event", png });
    await send({ image: "data:image/png;base64," + png });
    await send();
    await expect(send()).rejects.toThrow("limit");
    expect(sent.length).toBe(3);
    view = await call("view", { token: sam.token });
    expect(view.me.cardEmails).toBe(0);
    // The address went to the email service and nowhere else.
    expect(JSON.stringify(db.data)).not.toContain("@example.com");

    // With no email service set up, guests are not offered it and cannot ask for it.
    setMailer(null);
    db.data.guests[0].card_emails = 0;
    expect((await call("view", { token: sam.token })).me.cardEmails).toBe(0);
    await expect(send()).rejects.toThrow("no_email");
  } finally {
    setMailer(null);
  }
});

test("a guest at an event with no sign-up list is not offered the email", async () => {
  const { db, call } = await setUp("open", "1234", "host@example.com");
  setMailer(() => Promise.resolve());
  try {
    const guest = await call("join", { code: "open", name: "Thandi" });
    db.data.events[0].phase = "finished";
    expect((await call("view", { token: guest.token })).me.cardEmails).toBe(0);
    await expect(call("card.email", { token: guest.token, email: "thandi@example.com", image: "iVBORw0KGgo" + "A".repeat(200) })).rejects.toThrow("no_email");
  } finally {
    setMailer(null);
  }
});

test("the card email greets the guest and cannot be bent by a name", () => {
  const m = cardMessage({ name: "<b>Sam</b>", eventName: "Claude & Coffee" });
  expect(m.subject).toBe("Your card from Claude & Coffee");
  expect(m.html).not.toContain("<b>Sam</b>");
  expect(m.html).toContain("cid:card");
  expect(m.text).toContain("Hi <b>Sam</b>,");
  expect(m.text + m.html).not.toMatch(/[–—]/);
});
