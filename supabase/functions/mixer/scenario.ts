// A whole event from doors open to the wipe, driven only through the API.
// The same scenario runs in the tests (against the in-memory stand-in) and in
// scripts/simulate.ts (against a live test event), so the two cannot drift.
// It resets the event it runs on: never point it at an event people are using.
// deno-lint-ignore-file no-explicit-any

export type Call = (action: string, body?: Record<string, unknown>) => Promise<any>;

export type ScenarioOptions = {
  /** Calls the API. Must throw an Error with a `code` when the API answers with an error. */
  call: Call;
  code: string;
  pin: string;
  /** A host email for this event, or "" when the hosts table is empty. */
  email: string;
  guests?: number;
  /** Leaves the running timer with about this many seconds, 0 meaning it has run out. */
  jump: (secondsLeft: number) => Promise<void>;
  log?: (line: string) => void;
};

const EXPERIENCE = ["daily", "daily", "daily", "regular", "regular", "occasional", "new"];
const ROLES = ["engineering", "engineering", "data", "product", "design", "leadership", "student"];
const TOPICS = [
  ["Who answers for it when an AI agent gets it wrong?", "Will AI change what a junior job looks like?", "How far should we trust an answer we can't check?", "What should schools teach now?", "Does Claude make us sharper or lazier?"],
  ["Your best prompt habit", "What do you hand to Claude, and what do you keep?", "Setting up a project so Claude knows your work", "Checking Claude's work without redoing it", "The tool you built in an afternoon"],
  ["The oddest thing you have asked Claude", "Claude as a holiday planner", "If Claude had a favourite Cape Town coffee", "Worst autocorrect of your life", "A film Claude should star in"],
];

async function refused(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (e) {
    return String((e as { code?: string }).code ?? "error");
  }
  return "";
}

/** Runs a few calls at a time, so a live run stays within what the network allows. */
async function inBatches<T, R>(items: T[], size: number, run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map((item, j) => run(item, i + j)))));
  }
  return out;
}

export async function runEvent(o: ScenarioOptions) {
  const N = o.guests ?? 70;
  const SIZE = 6;
  const log = o.log ?? (() => {});
  const check = (cond: unknown, msg: string) => {
    if (!cond) throw new Error("CHECK FAILED: " + msg);
    log("ok  " + msg);
  };
  const host = (action: string, body: Record<string, unknown> = {}) => o.call("host." + action, { code: o.code, pin: o.pin, email: o.email, ...body });
  const sizesOf = (state: any): number[] => state.room.map((t: any) => t.guests.length);

  // ----- set up -----
  await host("reset", { confirm: "RESET" });
  await host("setSignups", { clear: true }).catch(() => {});
  let state = await host("setup", {
    totalRounds: 3, tableSize: SIZE, tableCount: Math.max(4, Math.ceil(N / SIZE) + 2), voteSeconds: 60, roundMinutes: 20, roomMinutes: 10, votesEach: 2,
    groupNames: ["Serious", "Practical", "Fun"],
  });
  state = await host("setTopics", { topics: TOPICS.flatMap((list, g) => list.map((text) => ({ group: g + 1, text }))) });
  check(state.event.phase === "lobby" && state.guests.length === 0, "starts empty with doors open");
  check(state.topics.length === 15 && state.event.groupNames.join() === "Serious,Practical,Fun", "three groups of prepared topics");

  check((await refused(() => o.call("host.state", { code: o.code, pin: "0000000", email: o.email }))) === "bad_login", "a wrong PIN is refused");
  if (o.email) {
    check((await refused(() => o.call("host.state", { code: o.code, pin: o.pin, email: "someone.else@example.com" }))) === "bad_login", "the right PIN with an email that is not a host's is refused");
  }

  // ----- sign-up list -----
  const people = Array.from({ length: N }, (_, i) => ({
    email: `guest${i + 1}@example.com`,
    firstName: `Guest ${i + 1}`,
    experience: EXPERIENCE[i % EXPERIENCE.length],
    willHost: i % 5 < 2,
    role: ROLES[(i * 3) % ROLES.length],
    question: `Question from guest ${i + 1}?`,
  }));
  state = await host("setSignups", { rows: people });
  check(state.signups.total === N && state.signups.offeredToHost === people.filter((p) => p.willHost).length, `${N} sign-ups loaded with their details`);
  check((await o.call("info", { code: o.code })).asksEmail === true, "the sign-in page asks for the registration email");
  check((await refused(() => o.call("join", { code: o.code, name: "Nomail" }))) === "bad_email", "signing in without an email is refused");
  check((await refused(() => o.call("join", { code: o.code, name: "Typo", email: "typo@example.com" }))) === "email_not_found", "an email that is not on the list is questioned");

  // ----- arrivals: a table straight away, and it never changes -----
  const tokens: string[] = [];
  const firstTable = new Map<string, number>();
  await inBatches(people, 1, async (p, i) => {
    const d = await o.call("join", { code: o.code, name: p.firstName, email: p.email.toUpperCase(), deviceId: `sim-${i}` });
    tokens[i] = d.token;
  });
  let views: any[] = await inBatches(tokens, 4, (token) => o.call("view", { token }));
  check(views.every((v) => v.table && v.table.number >= 1), "every guest has a table the moment they sign in");
  views.forEach((v, i) => firstTable.set(tokens[i], v.table.number));
  state = await host("state");
  check(state.guests.length === N && state.signups.arrived === N, `${N} guests checked in and matched to the sign-up list`);
  let sizes = sizesOf(state);
  check(Math.max(...sizes) <= SIZE && sizes.filter((s) => s < SIZE).length <= 2, `tables fill to ${SIZE} with at most two part-filled: ${sizes.join(" ")}`);
  check(state.guests.filter((g: any) => g.willHost).length === people.filter((p) => p.willHost).length, "the offer to host a table came across from the sign-up");

  const again = await o.call("join", { code: o.code, name: " guest 1 ", email: "guest1@example.com", deviceId: "another-phone" });
  check(again.token === tokens[0], "signing in again with the same name and email returns the same guest");
  check((await refused(() => o.call("join", { code: o.code, name: "Someone Else", email: "guest1@example.com" }))) === "name_mismatch", "the same email with a different name is refused");

  const walkIn = await o.call("join", { code: o.code, name: "Walk-in", email: "walkin@example.com", anyway: true, deviceId: "walk-in" });
  tokens.push(walkIn.token);
  state = await host("state");
  check(state.signups.notOnList === 1, "a guest who is not on the list gets in and is flagged to the host");

  // ----- topics from the room -----
  await o.call("suggest", { token: tokens[1], text: "Is writing prompts a real skill?" });
  const v1 = await o.call("view", { token: tokens[1] });
  check(v1.topics.mine.length === 1 && v1.topics.mine[0].status === "pending", "a suggested topic waits for a host");
  state = await host("state");
  const pending = state.topics.find((t: any) => t.status === "pending");
  check(pending && pending.group == null, "the host sees the suggestion with no group yet");
  state = await host("updateTopic", { topicId: pending.id, status: "approved", group: 1 });
  check(state.topics.filter((t: any) => t.group === 1 && t.status === "approved").length === 6, "approving it adds it to the first group");

  // ----- three rounds -----
  const tablesByGuest = new Map<string, number[]>();
  for (let round = 1; round <= 3; round++) {
    if (round === 1) {
      state = await host("advance", { fromPhase: "lobby", fromRound: 0 });
      check(state.event.phase === "vote" && state.event.round === 1, "round 1 voting is open");
      views = await inBatches(tokens, 4, (token) => o.call("view", { token }));
      const moved = views.filter((v, i) => firstTable.has(tokens[i]) && v.table.number !== firstTable.get(tokens[i]));
      check(moved.length <= 4 && moved.every((v) => v.table.moved), `locking in round 1 moved ${moved.length} people, and told them`);
      sizes = sizesOf(state);
      check(Math.max(...sizes) <= SIZE + 1 && sizes.filter((s) => s <= 3).length <= 1, `round 1 tables: ${sizes.join(" ")}`);
    } else {
      check(state.event.phase === "seating" && state.event.round === round, `round ${round} tables are out`);
      sizes = sizesOf(state);
      check(Math.max(...sizes) - Math.min(...sizes) <= 1 && Math.max(...sizes) <= SIZE + 1, `round ${round} tables are even: ${sizes.join(" ")}`);
      views = await inBatches(tokens, 4, (token) => o.call("view", { token }));
      check(views.every((v) => v.table && typeof v.table.newFaces === "number"), `round ${round}: every guest has a new table and a count of new faces`);
      state = await host("advance", { fromPhase: "seating", fromRound: round });
      check(state.event.phase === "vote", `round ${round} voting is open`);
      views = await inBatches(tokens, 4, (token) => o.call("view", { token }));
    }
    check(state.tablesWithoutHost === 0, `round ${round}: every table has a host`);
    for (let i = 0; i < tokens.length; i++) {
      const list = tablesByGuest.get(tokens[i]) ?? [];
      list.push(views[i].table.number);
      tablesByGuest.set(tokens[i], list);
    }

    // voting
    const ballot = views[0].vote;
    check(ballot.options.length === state.topics.filter((t: any) => t.group === round && t.status === "approved").length, `round ${round}: phones list the "${state.round.group}" topics`);
    check(ballot.options.every((opt: any) => !("votes" in opt)) && views[0].round.top.length === 0, "phones show no vote counts");
    check((await refused(() => o.call("vote", { token: tokens[0], topicIds: ballot.options.slice(0, 3).map((x: any) => x.id) }))) === "bad_vote", "more than two votes are refused");
    const voters = tokens.slice(0, Math.floor(tokens.length * 0.8));
    await inBatches(voters, 4, (token, i) => {
      // Skewed on purpose, so there is a clear order.
      const a = ballot.options[i % 3 === 0 ? 0 : i % ballot.options.length].id;
      const b = ballot.options[(i * 7 + 1) % ballot.options.length].id;
      return o.call("vote", { token, topicIds: a === b ? [a] : [a, b] });
    });
    let screen = await o.call("room", { code: o.code });
    check(screen.vote.voted === voters.length && screen.vote.of === tokens.length, `the big screen shows ${voters.length} of ${tokens.length} have voted`);
    check(screen.vote.options.some((x: any) => x.votes > 0), "the big screen shows the counts");
    const lead = [...screen.vote.options].sort((a: any, b: any) => b.votes - a.votes)[0];

    if (round === 2) {
      state = await host("advance", { fromPhase: "vote", fromRound: round });
    } else {
      await o.jump(0);
      screen = await o.call("room", { code: o.code });
      state = await host("state");
    }
    check(state.event.phase === "wheel", round === 2 ? "the host can end voting early" : "voting ends by itself when the time is up");
    check(state.round.top.length === 3 && state.round.top[0].id === lead.id, "the top three go on the wheel, most votes first");
    check((await refused(() => host("advance", { fromPhase: "wheel", fromRound: round }))) === "not_spun", "the round cannot start before the wheel is spun");
    state = await host("spin");
    const chosen = state.round.topic;
    check(chosen && state.round.top.some((t: any) => t.text === chosen), `the wheel picked one of the three: "${chosen}"`);
    state = await host("spin");
    check(state.round.topic === chosen, "a second spin changes nothing");

    // table discussion
    state = await host("advance", { fromPhase: "wheel", fromRound: round });
    check(state.event.phase === "table" && state.event.endsAt, "the table discussion is running on a timer");
    check((await refused(() => host("advance", { fromPhase: "wheel", fromRound: round }))) === "stale", "a repeated press is refused");
    views = await inBatches(tokens, 4, (token) => o.call("view", { token }));
    check(views.every((v) => v.round.topic === chosen), "every phone shows the chosen topic");
    const hosts = views.filter((v) => v.table.iAmHost);
    check(hosts.length === state.room.length && views.every((v) => v.table.host), "each table has one host, and everyone at the table can see who");

    if (round === 2) {
      // someone arrives late, and a table host leaves
      const late = await o.call("join", { code: o.code, name: "Late", email: "late@example.com", anyway: true, deviceId: "late" });
      tokens.push(late.token);
      check((await o.call("view", { token: late.token })).table, "a latecomer gets a table straight away");
      const goneHost = state.guests.find((g: any) => g.isHost);
      state = await host("markLeft", { guestId: goneHost.id });
      const table = state.room.find((t: any) => t.number === goneHost.table) ?? state.room[0];
      check(state.guests.find((g: any) => g.id === goneHost.id).left && !table.guests.some((g: any) => g.name === goneHost.name), "a guest marked as gone leaves their table");
      state = await host("markLeft", { guestId: goneHost.id, left: false });
    }

    // room discussion
    if (round === 1) {
      await o.jump(0);
      await o.call("room", { code: o.code });
      state = await host("state");
      check(state.event.phase === "room", "the room discussion opens by itself when the table time is up");
    } else {
      state = await host("advance", { fromPhase: "table", fromRound: round });
      check(state.event.phase === "room", "the host can open the room discussion early");
    }
    await inBatches(tokens.slice(0, 20), 4, (token, i) => o.call("rate", { token, up: i % 5 !== 0 }));
    state = await host("state");
    const result = state.results.find((r: any) => r.round === round);
    check(result.up === 16 && result.down === 4 && result.topic === chosen, "thumbs up and down are counted for the host");
    check((await o.call("view", { token: tokens[0] })).rating.mine === false, "a guest sees their own rating");

    state = await host("advance", { fromPhase: "room", fromRound: round });
  }
  check(state.event.phase === "finished", "the event finishes after the last room discussion");
  const revisits = [...tablesByGuest.values()].filter((l) => new Set(l).size !== l.length).length;
  // A small room has too few tables for everyone to get a new number every round.
  check(revisits <= (N >= 40 ? 2 : N / 2), `${revisits} guests sat at the same table number twice`);
  check(state.repeatPairs <= (N >= 40 ? Math.ceil(N / 5) : N), `${state.repeatPairs} pairs shared a table more than once`);
  check((await o.call("view", { token: tokens[0] })).event.phase === "finished", "phones show the closing screen");

  // ----- practice event with pretend guests -----
  const practice = await host("practice", { guests: 30 });
  const pcode = practice.practiceCode;
  const phost = (action: string, body: Record<string, unknown> = {}) => o.call("host." + action, { code: pcode, pin: o.pin, email: o.email, ...body });
  let p = await phost("state");
  check(p.event.practice && p.guests.length === 30 && p.guests.every((g: any) => g.bot && g.table), "the practice event has 30 pretend guests, each with a table");
  check(p.topics.filter((t: any) => t.status === "approved").length >= 15, "the practice event has the same topics");
  check((await refused(() => host("addBots", { count: 5 }))) === "not_practice", "pretend guests cannot be added to the real event");
  p = await phost("advance", { fromPhase: "lobby", fromRound: 0 });
  const realState = await host("state");
  check(realState.event.phase === "finished" && realState.guests.every((g: any) => !g.bot), "practising does not touch the real event");
  state = await host("practice", { guests: 0 });
  check(state.practiceCode === pcode, "the practice event can be started afresh");

  // ----- afterwards -----
  state = await host("wipe", { confirm: "DELETE" });
  check(state.guests.length === 0 && state.signups.total === 0 && state.event.phase === "lobby" && state.practiceCode == null, "deleting attendee data removes every guest, the sign-up list and the practice event");
  check(state.topics.length === 15, "the prepared topics are kept");
  return { pcode };
}

/**
 * The awkward morning: everything a host might meet that the tidy run above
 * does not. A fuller room than there are seats, nobody voting, ties, two hosts
 * pressing at once, people leaving and arriving at every step, and a host who
 * pauses, goes back and skips. Returns the things worth knowing, for the log.
 */
export async function runDrills(o: ScenarioOptions) {
  const N = o.guests ?? 90;
  const SIZE = 6;
  const TABLES = Math.ceil(N / SIZE);
  const log = o.log ?? (() => {});
  const notes: string[] = [];
  const check = (cond: unknown, msg: string) => {
    if (!cond) throw new Error("CHECK FAILED: " + msg);
    log("ok  " + msg);
  };
  const note = (msg: string) => {
    notes.push(msg);
    log("note " + msg);
  };
  const host = (action: string, body: Record<string, unknown> = {}) => o.call("host." + action, { code: o.code, pin: o.pin, email: o.email, ...body });
  const sizesOf = (state: any): number[] => state.room.map((t: any) => t.guests.length);
  const viewAll = (list: string[]) => inBatches(list, 4, (token) => o.call("view", { token }));

  // ----- a room with exactly as many seats as accepted guests -----
  await host("reset", { confirm: "RESET" });
  await host("setSignups", { clear: true }).catch(() => {});
  let state = await host("setup", {
    totalRounds: 3, tableSize: SIZE, tableCount: TABLES, voteSeconds: 120, roundMinutes: 20, roomMinutes: 10, votesEach: 2,
    groupNames: ["Serious", "Practical", "Fun"],
  });
  await host("setTopics", { topics: TOPICS.flatMap((list, g) => list.map((text) => ({ group: g + 1, text }))) });
  const people = Array.from({ length: N }, (_, i) => ({
    email: `guest${i + 1}@example.com`,
    // Every seventh guest shares a first name with someone else.
    firstName: i % 7 === 0 ? "Sam" : `Guest ${i + 1}`,
    experience: EXPERIENCE[i % EXPERIENCE.length],
    // Only a handful offered to host a table: fewer than there are tables.
    willHost: i < Math.floor(TABLES / 2),
    role: ROLES[(i * 3) % ROLES.length],
    question: "",
  }));
  await host("setSignups", { rows: people });

  // ----- doors: everyone turns up, then more people than there are seats -----
  const tokens: string[] = [];
  const names: string[] = [];
  await inBatches(people, 1, async (p, i) => {
    const d = await o.call("join", { code: o.code, name: p.firstName, email: p.email, deviceId: `drill-${i}` });
    tokens[i] = d.token;
    names[i] = d.name;
  });
  state = await host("state");
  check(state.guests.length === N && sizesOf(state).every((s) => s === SIZE), `a full house: ${N} guests fill ${TABLES} tables of ${SIZE}`);
  check(new Set(names.map((n) => n.toLowerCase())).size === N, `guests who share a first name are told apart (${names.filter((n) => /^Sam/.test(n)).slice(0, 4).join(", ")}, ...)`);
  const extras: string[] = [];
  for (let i = 0; i < 5; i++) {
    const d = await o.call("join", { code: o.code, name: `Extra ${i + 1}`, email: `extra${i + 1}@example.com`, anyway: true, deviceId: `extra-${i}` });
    extras.push(d.token);
  }
  state = await host("state");
  let sizes = sizesOf(state);
  check(state.guests.length === N + 5 && (await viewAll(extras)).every((v) => v.table?.number >= 1), "five more than there are seats still get a table each, nobody is turned away");
  check(Math.max(...sizes) <= SIZE + 1, `the extra people are spread out, no table above ${SIZE + 1}: ${sizes.join(" ")}`);
  check(state.signups.notOnList === 5, "the host sees the five who were not on the sign-up list");
  tokens.push(...extras);

  // ----- the phone side of things going wrong -----
  const second = await o.call("join", { code: o.code, name: names[3], email: "GUEST4@example.com ", deviceId: "a-borrowed-phone" });
  check(second.token === tokens[3], "a guest whose phone dies signs in on another phone and gets the same seat");
  check((await refused(() => o.call("view", { token: "00000000-0000-4000-8000-000000000000" }))) === "no_guest", "a phone the app does not know is sent back to the sign-in page");
  for (let i = 0; i < 3; i++) await o.call("join", { code: o.code, name: `Shared ${i + 1}`, email: `shared${i + 1}@example.com`, anyway: true, deviceId: "one-shared-phone" }).then((d) => tokens.push(d.token));
  check((await refused(() => o.call("join", { code: o.code, name: "Shared 4", email: "shared4@example.com", anyway: true, deviceId: "one-shared-phone" }))) === "device_limit", "one phone can sign in three people, the fourth is sent to a host");
  state = await host("addGuest", { name: "No Phone" });
  check(state.guests.some((g: any) => g.name === "No Phone" && g.table), "a host can add a guest who has no phone, and they get a table");
  const total = () => state.guests.filter((g: any) => !g.left).length;

  // ----- round 1: nobody votes -----
  state = await host("advance", { fromPhase: "lobby", fromRound: 0 });
  check(state.event.phase === "vote", "round 1 voting opens");
  await o.jump(0);
  await o.call("room", { code: o.code });
  state = await host("state");
  check(state.event.phase === "wheel" && state.round.top.length === 3 && state.round.top.every((t: any) => t.votes === 0), "nobody votes: the wheel still gets three topics, all on zero");

  // ----- back to the vote, and a dead heat -----
  state = await host("back", { fromPhase: "wheel", fromRound: 1 });
  check(state.event.phase === "vote" && state.event.endsAt, "the host reopens the vote with a fresh timer");
  let views: any[] = await viewAll(tokens.slice(0, 40));
  const ballot = views[0].vote.options;
  await inBatches(tokens.slice(0, 40), 4, (token, i) => o.call("vote", { token, topicIds: [ballot[i % 4].id] }));
  state = await host("advance", { fromPhase: "vote", fromRound: 1 });
  const tied = state.round.top.map((t: any) => t.votes);
  check(tied.join() === "10,10,10", "a four-way tie puts three of the tied topics on the wheel");
  const order = state.round.top.map((t: any) => t.id).join();
  const sameOrder = (await Promise.all([o.call("room", { code: o.code }), o.call("view", { token: tokens[0] }), host("state")])).every((x) => x.round.top.map((t: any) => t.id).join() === order);
  check(sameOrder, "every screen shows the tied topics in the same order");
  check((await refused(() => o.call("vote", { token: tokens[50], topicIds: [ballot[0].id] }))) === "no_vote", "a vote sent after voting closed is refused, with a plain message");

  // ----- two hosts press at the same moment -----
  const spins = await Promise.all([host("spin"), host("spin")]);
  check(spins[0].round.topic && spins[0].round.topic === spins[1].round.topic, "two hosts spin at once: one topic, the same on both");
  const presses = await Promise.allSettled([host("advance", { fromPhase: "wheel", fromRound: 1 }), host("advance", { fromPhase: "wheel", fromRound: 1 })]);
  state = await host("state");
  check(state.event.phase === "table", "two hosts press next at once: the event moves one step, not two");
  const refusedPress = presses.filter((p) => p.status === "rejected").length;
  note(`two presses at once: ${2 - refusedPress} went through, ${refusedPress} got "the event has already moved on"`);

  // ----- the table discussion: tables with no volunteer, pause, time changes -----
  check(state.tablesWithoutHost > 0, `with too few volunteers, ${state.tablesWithoutHost} of ${state.room.length} tables have no table host and the host page says so`);
  views = await viewAll(tokens.slice(0, 30));
  const leaderless = views.find((v) => !v.table.host);
  check(leaderless && !leaderless.table.iAmHost, "a table with no volunteer is asked who will kick things off");
  const orphan = state.room.find((t: any) => !t.guests.some((g: any) => g.host));
  const named = state.guests.find((g: any) => g.table === orphan.number && !g.left);
  state = await host("setTableHost", { guestId: named.id });
  check(state.room.find((t: any) => t.number === orphan.number).guests.some((g: any) => g.name === named.name && g.host), "a host can name anyone as table host from the host page");

  state = await host("timer", { op: "pause" });
  const held = state.event.pausedLeft;
  check(held > 19 * 60 && state.event.endsAt == null, "the host pauses the table timer");
  const pausedView = await o.call("view", { token: tokens[0] });
  check(pausedView.event.pausedLeft === held && pausedView.event.phase === "table", "phones show the timer as paused, at the same time left");
  state = await host("timer", { op: "add", seconds: -600 });
  check(state.event.pausedLeft === held - 600, "ten minutes can be taken off while paused");
  state = await host("timer", { op: "add", seconds: -3600 });
  check(state.event.pausedLeft === 5, "taking off more than is left stops at five seconds, it never goes negative");
  state = await host("timer", { op: "restart" });
  check(state.event.pausedLeft === 20 * 60, "restart gives the full 20 minutes back, still paused");
  state = await host("timer", { op: "resume" });
  check(state.event.endsAt && state.event.pausedLeft == null, "resume starts the clock again");

  // ----- people arriving and leaving in the middle of a round -----
  const lateTable = await o.call("join", { code: o.code, name: "Late Table", email: "late-table@example.com", anyway: true, deviceId: "late-1" });
  tokens.push(lateTable.token);
  const lateView = await o.call("view", { token: lateTable.token });
  check(lateView.table?.number >= 1 && lateView.round.topic, "someone arriving during the table discussion gets a table and sees the topic");
  state = await host("state");
  const walker = state.guests.find((g: any) => g.isHost && !g.left && /^(Guest|Sam)/.test(g.name));
  state = await host("markLeft", { guestId: walker.id });
  const theirTable = state.room.find((t: any) => t.number === walker.table);
  check(!theirTable || !theirTable.guests.some((g: any) => g.name === walker.name), "a table host who leaves is taken off the table");
  const walkerIndex = names.indexOf(walker.name);
  if (walkerIndex >= 0) {
    check((await refused(() => o.call("rate", { token: tokens[walkerIndex], up: true }))) !== "", "someone marked as gone cannot rate until they are back");
    const back = await o.call("join", { code: o.code, name: walker.name, email: people[walkerIndex].email });
    check(back.back === true && (await o.call("view", { token: back.token })).table?.number >= 1, "signing in again brings them back to a table");
  }
  const removed = state.guests.find((g: any) => g.name === "Shared 3");
  await host("removeGuest", { guestId: removed.id });
  check((await refused(() => o.call("view", { token: tokens[N + 5 + 2] }))) === "no_guest", "a guest a host removes is sent back to the sign-in page");
  tokens.splice(N + 5 + 2, 1);

  // ----- back to the wheel, change the topic by hand, and on again -----
  state = await host("back", { fromPhase: "table", fromRound: 1 });
  check(state.event.phase === "wheel" && state.round.topic, "back from the tables to the wheel keeps the topic");
  const other = state.round.top.find((t: any) => t.text !== state.round.topic);
  state = await host("pickTopic", { topicId: other.id });
  check(state.round.topic === other.text && state.round.picked, "the host swaps to another of the top three without a spin");
  state = await host("advance", { fromPhase: "wheel", fromRound: 1 });
  check((await o.call("view", { token: tokens[5] })).round.topic === other.text, "phones follow the changed topic");

  // ----- the table timer runs out with nobody touching anything -----
  await o.jump(0);
  const afterTime = await o.call("view", { token: tokens[7] });
  check(afterTime.event.phase === "room", "the table timer runs out and a guest's phone alone moves the room on");
  await inBatches(tokens.slice(0, 12), 4, (token, i) => o.call("rate", { token, up: i % 3 !== 0 }));
  const lateRoom = await o.call("join", { code: o.code, name: "Late Room", email: "late-room@example.com", anyway: true, deviceId: "late-2" });
  tokens.push(lateRoom.token);
  check((await o.call("view", { token: lateRoom.token })).table?.number >= 1, "someone arriving during the room discussion gets a table");
  await o.jump(0);
  state = await host("state");
  check(state.event.phase === "room", "the room discussion never ends by itself: it waits for a host");

  // ----- round 2: new tables, then everything a host can do to the vote -----
  state = await host("advance", { fromPhase: "room", fromRound: 1 });
  check(state.event.phase === "seating" && state.event.round === 2, "round 2 tables are out");
  sizes = sizesOf(state);
  check(Math.max(...sizes) - Math.min(...sizes) <= 1, `round 2 tables are even with ${total()} in the room: ${sizes.join(" ")}`);
  const lateSeating = await o.call("join", { code: o.code, name: "Late Seating", email: "late-seating@example.com", anyway: true, deviceId: "late-3" });
  tokens.push(lateSeating.token);
  check((await o.call("view", { token: lateSeating.token })).table?.number >= 1, "someone arriving while people change tables gets a table");
  const seatsBefore = JSON.stringify((await viewAll(tokens.slice(0, 20))).map((v) => v.table.number));
  state = await host("back", { fromPhase: "seating", fromRound: 2 });
  check(state.event.phase === "room" && state.event.round === 1, "back from the new tables to the room discussion");
  const lateAgain = await o.call("join", { code: o.code, name: "Late Again", email: "late-again@example.com", anyway: true, deviceId: "late-4" });
  tokens.push(lateAgain.token);
  state = await host("advance", { fromPhase: "room", fromRound: 1 });
  const seatsAfter = JSON.stringify((await viewAll(tokens.slice(0, 20))).map((v) => v.table.number));
  check(seatsBefore === seatsAfter, "forward again gives everyone the same round 2 table, in case people had already moved");
  check((await o.call("view", { token: lateAgain.token })).table?.number >= 1 && (await o.call("view", { token: lateSeating.token })).table?.number >= 1, "and the people who arrived in between have a table too");

  state = await host("advance", { fromPhase: "seating", fromRound: 2 });
  check(state.event.phase === "vote" && state.event.round === 2, "round 2 voting opens");
  views = await viewAll(tokens);
  const ballot2 = views[0].vote.options;
  check(ballot2.length === 5 && ballot2.every((b: any) => !ballot.some((a: any) => a.id === b.id)), "round 2 votes on a different set of topics");
  // A runaway favourite.
  await inBatches(tokens.slice(0, 60), 4, (token, i) => o.call("vote", { token, topicIds: i % 6 === 0 ? [ballot2[1].id] : [ballot2[0].id] }));
  // Everyone pulls to refresh at the same time.
  const t0 = Date.now();
  views = await viewAll(tokens);
  const burst = Date.now() - t0;
  check(views.every((v) => v.event.phase === "vote" && v.table?.number >= 1), `all ${tokens.length} phones refresh at once and every one comes back right`);
  note(`${tokens.length} refreshes took ${burst} ms in this run (four at a time from here)`);
  const mine = views.slice(0, 60).every((v) => v.vote.mine.length === 1);
  check(mine, "a refresh keeps each guest's own picks");
  state = await host("timer", { op: "pause" });
  await o.jump(0);
  await o.call("vote", { token: tokens[70], topicIds: [ballot2[0].id] });
  state = await host("state");
  check(state.event.phase === "vote" && state.vote.voted === 61, "a paused vote stays open as long as the host likes, and still takes votes");
  state = await host("pickTopic");
  check(state.event.phase === "wheel" && state.round.picked && state.round.topic === ballot2[0].text, "an obvious winner: the host ends the vote and skips the wheel in one press");
  check((await o.call("room", { code: o.code })).round.picked === true, "the big screen shows the chosen topic, with no wheel");
  state = await host("advance", { fromPhase: "wheel", fromRound: 2 });
  check(state.event.phase === "table", "round 2 tables are talking");

  // ----- slides never disturb the event -----
  state = await host("slide", { index: 8 });
  const during = await o.call("view", { token: tokens[2] });
  check((await o.call("room", { code: o.code })).event.slide === 8 && during.event.phase === "table" && during.round.topic === ballot2[0].text, "a slide on the big screen changes nothing on phones, and the timer keeps running");
  state = await host("slide", { index: null });
  check(state.event.slide == null && state.event.endsAt, "back to the event screen, timer still running");
  await host("slide", { index: 8 });
  await o.jump(0);
  await o.call("view", { token: tokens[2] });
  check((await o.call("room", { code: o.code })).event.slide == null, "a slide left up gives way when the table timer ends and the room discussion opens");
  state = await host("back", { fromPhase: "room", fromRound: 2 });
  check(state.event.phase === "table" && state.event.endsAt, "and the host can go back to the tables with a fresh timer");

  // ----- ending early by mistake, and undoing it -----
  state = await host("finish");
  check(state.event.phase === "finished", "a host ends the event early");
  check((await refused(() => o.call("join", { code: o.code, name: "Too Late", email: "too-late@example.com", anyway: true }))) === "closed", "nobody can sign in to a finished event");
  state = await host("back", { fromPhase: "finished", fromRound: 2 });
  check(state.event.phase === "room" && state.event.round === 2, "and takes it back: the event is at the round 2 room discussion");

  // ----- a third of the room goes home before the last round -----
  state = await host("state");
  const here = state.guests.filter((g: any) => !g.left);
  const leaving = here.filter((_: any, i: number) => i % 3 === 0);
  await inBatches(leaving, 4, (g: any) => host("markLeft", { guestId: g.id }));
  state = await host("advance", { fromPhase: "room", fromRound: 2 });
  sizes = sizesOf(state);
  check(state.event.phase === "seating" && state.event.round === 3, "round 3 tables are out");
  check(sizes.reduce((a, b) => a + b, 0) === here.length - leaving.length, `the ${leaving.length} who left are not seated`);
  check(Math.max(...sizes) - Math.min(...sizes) <= 1 && Math.min(...sizes) >= SIZE - 2, `the ${here.length - leaving.length} who stayed are at ${sizes.length} even tables, none left thin: ${sizes.join(" ")}`);
  note(`round 3 used ${sizes.length} of ${TABLES} tables after ${leaving.length} people left`);
  state = await host("advance", { fromPhase: "seating", fromRound: 3 });
  state = await host("pickTopic");
  state = await host("advance", { fromPhase: "wheel", fromRound: 3 });
  state = await host("advance", { fromPhase: "table", fromRound: 3 });
  state = await host("advance", { fromPhase: "room", fromRound: 3 });
  check(state.event.phase === "finished", "the last round finishes the event");
  check((await refused(() => host("advance", { fromPhase: "finished", fromRound: 3 }))) !== "", "there is nothing after the end to press into");
  const card = await o.call("view", { token: tokens[1] });
  check(card.event.phase === "finished", "phones show the keepsake card");

  state = await host("wipe", { confirm: "DELETE" });
  check(state.guests.length === 0 && state.signups.total === 0, "afterwards, deleting attendee data leaves nothing behind");
  return { notes };
}
