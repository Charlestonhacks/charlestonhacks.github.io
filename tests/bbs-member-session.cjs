// Install playwright and zmachine@0.3.0 outside the site and set NODE_PATH to
// that node_modules directory. Set ZMACHINE_ESM to its zmachine/dist/zmachine.esm.min.js. CHROMIUM_PATH=/path/to/chromium node tests/bbs-member-session.cjs
// All requests are fulfilled from disk or aborted, including third-party analytics.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const origin = "https://bbs.test";

function fakeClient(_url, _key, options) {
  window.testFetch = options.global.fetch;
  const state = window.fixture = {
    extra: [], calls: [], holds: {}, pending: {}, profiles: {},
    change(id, seconds = 3600) {
      state.extra = [];
      state.session = id ? { user: { id }, expires_at: Date.now()/1000 + seconds } : null;
      state.notify(id ? "SIGNED_IN" : "SIGNED_OUT", state.session);
    },
    async result(key, data) {
      state.calls.push(key);
      if (state.failHistory && key.startsWith("history-")) return { status: 500, error: Error("busy") };
      if (key === "profile-failure") return { error: new Error("offline") };
      if (state.holds[key]) await new Promise(resolve => { state.pending[key] = resolve; });
      return { data };
    }
  };
  return {
    auth: {
      getSession: async () => ({ data: { session: state.session } }),
      getUser: async () => ({ data: { user: state.session.user } }),
      onAuthStateChange(fn) { state.notify = fn; },
      async signOut({ scope }) {
        if (scope !== "local") throw Error("Unexpected scope");
        const failure = state.failSignOut;
        state.failSignOut = null;
        if (failure) {
          await state.result("logout", null);
          const error = Error("Synthetic sign-out failure");
          if (failure === "reject") throw error;
          return { error };
        }
        state.change(null);
        return {};
      }
    },
    from(table) {
      const id = state.session?.user.id;
      const row = { id: 1, username: "Historical label", user_id: null,
        text: "history-" + id, created_at: "2026-01-01T00:00:00Z" };
      return {
        select() { return this; },
        abortSignal(signal) {
          // Deliberately allow responses after cancellation to test the epoch guard.
          if (!signal) throw Error("missing abort signal");
          return this;
        },
        then(resolve, reject) { this.response().then(resolve, reject); },
        range(start, end) {
          this.bounds = [start, end];
          if (end > 150) this.kind = "older";
          return this;
        },
        async response() {
          if (table === "bbs_messages" && window.shared) {
            const data = await shared(id, this.bounds, this.post, this.remove, this.orders);
            return state.result("snapshot", data);
          }
          return table === "bbs_online_active"
            ? state.result("presence-" + id, [{ username: "online-" + id }])
            : state.result((this.kind || "history") + "-" + id,
                id === "paged" && !this.kind
                  ? Array.from({ length: 151 }, (_, i) => ({ ...row, id: i + 1 }))
                  : [...state.extra, { ...row, id: 999, text: (this.kind || "history") + "-" + id }]);
        },
        upsert() { return { abortSignal: async () => ({}) }; },
        delete() { this.deleting = true; return this; },
        eq(key, value) { if (this.deleting) this.remove = value; return this; },
        order(key, { ascending }) { (this.orders ||= []).push([key, ascending]); return this; },
        is(column, value) {
          if (column !== "channel_id" || value !== null) throw Error("missing channel filter");
          return this;
        },
        maybeSingle() {
          return state.result("profile-" + id, state.profiles[id] === undefined
            ? { name: id, onboarding_completed: true, profile_completed: true, is_disabled: id === "disabled", user_role: id === "admin" ? "Admin" : "Member" }
            : state.profiles[id]);
        },
        insert(value) { this.post = value; return this; },
        single() { if (window.shared) return this.response(); return state.result("send-" + id, { ...row, ...this.post, id: 99 }); },
        limit() { return this; }
      };
    },
    channel() { throw Error("unexpected subscription"); }
  };
}

// Shared synthetic store behind separate pages. No stream or browser storage.
async function twoClients(context) {
  const stamp = "2026-01-01T00:00:00Z";
  const row = id => ({ id, created_at: stamp, text: "row-" + id, username: "Member" });
  let rows = Array.from({ length: 311 }, (_, i) => row(i + 1));
  const denied = [];
  const open = async id => {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("dialog", d => d.accept());
    await page.exposeFunction("shared", (actor, bounds, post, remove, order) => {
      if (actor === "disabled") { denied.push(actor); return []; }
      if (post) {
        const message = { ...row(313), ...post };
        rows.unshift(message);
        return message;
      }
      if (remove) {
        assert.equal(actor, "admin");
        rows = rows.filter(r => r.id !== Number(remove));
        return { id: remove };
      }
      assert.deepEqual(order, [["created_at", false], ["id", false]]);
      const [start, end] = bounds;
      assert.ok(end - start <= 450);
      return rows.slice().sort((a,b) => b.id - a.id).slice(start, end + 1);
    });
    await page.goto(origin + "/bbs.html");
    await page.getByText("Sign in for member chat").waitFor();
    await page.evaluate(id => {
      fixture.holds.snapshot = id === "reader";
      fixture.change(id);
    }, id);
    return page;
  };
  const count = (p, n) => p.waitForFunction(n =>
    document.querySelectorAll("[data-message-id]").length === n, n);
  const tick = p => p.evaluate(() => window.dispatchEvent(new Event("online")));
  const a = await open("reader");
  await a.waitForFunction(() => fixture.pending.snapshot !== undefined);
  rows.push(row(312)); // legacy writer between initial request and render
  await a.evaluate(() => { fixture.holds.snapshot = false; fixture.pending.snapshot(); });
  await count(a, 150);
  await a.click("#bbs-refresh");
  await a.locator('[data-message-id="312"]').waitFor();
  for (const n of [300, 312]) {
    await a.click("#bbs-older");
    await count(a, n);
  }
  assert.deepEqual(await a.locator("[data-message-id]").evaluateAll(nodes =>
    nodes.map(el => Number(el.dataset.messageId))), Array.from({length:312}, (_, i) => i + 1));
  console.log("PASS initial race, legacy insert, tied timestamps and pagination");

  const b = await open("admin");
  const c = await open("disabled");
  await c.getByText(/profile is disabled/).waitFor();
  await count(b, 150);
  await a.fill("#bbs-input", "shared-post");
  await a.press("#bbs-input", "Enter");
  await count(a, 313);
  assert.equal(await b.getByText("shared-post").count(), 0);
  await b.click("#bbs-refresh");
  await b.getByText("shared-post").waitFor();
  assert.match(await b.textContent("#bbs-live"), /refresh/i);
  await a.evaluate(() => window.dispatchEvent(new Event("offline")));
  await count(a, 0);
  assert.equal(await a.textContent("#bbs-live"), "Disconnected");
  await b.click('[data-delete-message="313"]');
  await b.getByText("Message removed.").waitFor();
  rows.push(...Array.from({length: 180}, (_, i) => row(i + 314)));
  await tick(a);
  await a.locator('[data-message-id="493"]').waitFor();
  await a.click("#bbs-older");
  await count(a, 300);
  await tick(a);
  await a.waitForFunction(() => document.querySelector("#bbs-live").dataset.state === "manual");
  const ids = await a.locator("[data-message-id]").evaluateAll(nodes => nodes.map(n => n.dataset.messageId));
  assert.equal(new Set(ids).size, 300);
  assert.ok(!ids.includes("313") && ids.includes("314"));
  rows = rows.filter(r => r.id !== 314);
  await a.locator('[data-message-id="314"]').waitFor();
  await a.click("#bbs-refresh");
  await a.locator('[data-message-id="314"]').waitFor({state:"detached"});
  await count(c, 0);
  assert.deepEqual(denied, []);
  console.log("PASS manual peer delivery, offline/resume, bulk catch-up, deletion, dedup and denied observer");

  await a.evaluate(() => { fixture.profiles.reader = { is_disabled: true }; });
  const start = Date.now();
  await a.getByText(/profile is disabled/).waitFor({timeout:15000});
  await count(a, 0);
  console.log("PASS foreground revocation in", Date.now() - start, "ms");
  await b.evaluate(() => {
    fixture.holds["profile-admin"] = true;
    window.dispatchEvent(new Event("online"));
  });
  await count(b, 0);
  assert.equal(await b.textContent("#bbs-live"), "Disconnected");
  await b.evaluate(() => {
    fixture.pending["profile-admin"]();
    window.dispatchEvent(new Event("pagehide"));
  });
  await count(b, 0);
  console.log("PASS stalled verification fails closed and late profile cannot restore history");
  await Promise.all([a,b,c].map(p => p.close()));
}

async function overload(context, pilot) {
  const p = await context.newPage();
  // Exercise the dormant pilot in memory only, without a user-facing toggle.
  if (pilot) await p.route("**/assets/js/bbs.js*", route => {
    const source = require("node:fs").readFileSync(path.join(root, "assets/js/bbs.js"), "utf8");
    return route.fulfill({ contentType: "application/javascript",
      body: source.replace("const ADAPTIVE_HISTORY = false;", "const ADAPTIVE_HISTORY = true;") });
  });
  await p.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await p.goto(origin + "/bbs.html");
  await p.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const advance = ms => p.clock.runFor(ms);
  const calls = key => p.evaluate(key => fixture.calls.filter(k => k === key).length, key);
  await p.evaluate(() => fixture.change("steady"));
  await advance(2000);
  assert.equal(await calls("history-steady"), 1);
  if (!pilot) {
    await advance(60000);
    assert.ok(await calls("profile-steady") >= 8);
    assert.ok(await calls("presence-steady") >= 3);
    assert.equal(await calls("history-steady"), 1);
    assert.match(await p.textContent("#bbs-live"), /Manual refresh/);
    await p.evaluate(() => {
      fixture.failHistory = true;
      document.querySelector("#bbs-refresh").click();
    });
    await advance(30000);
    assert.equal(await calls("history-steady"), 2);
    assert.match(await p.textContent("#bbs-live"), /retry manually/);
    await p.evaluate(() => {
      fixture.failHistory = false;
      document.querySelector("#bbs-refresh").click();
    });
    await advance(100);
    assert.equal(await calls("history-steady"), 3);
    await p.evaluate(() => { fixture.profiles.steady = { is_disabled: true }; });
    await advance(15000);
    assert.equal(await p.locator("[data-message-id]").count(), 0);
    assert.equal(await calls("history-steady"), 3);
    console.log("PASS manual default, no idle snapshots, retry, independent revocation");
    await p.close();
    return;
  }
  await advance(15000);
  assert.ok(await calls("profile-steady") >= 3);
  assert.equal(await calls("history-steady"), 2);
  console.log("PASS independent authorization during idle history");

  await p.evaluate(() => {
    fixture.holds["history-steady"] = true;
    document.querySelector("#bbs-refresh").click();
  });
  await advance(100);
  const snapshots = await calls("history-steady");
  await advance(16000);
  assert.equal(await calls("history-steady"), snapshots);
  assert.ok(await calls("profile-steady") >= 5);
  await p.evaluate(() => {
    delete fixture.holds["history-steady"];
    fixture.pending["history-steady"]();
    fixture.failHistory = true;
  });
  await advance(100);
  for (let i = 0; i < 3; i++) {
    await p.evaluate(() => document.querySelector("#bbs-refresh").click());
    await advance(1800);
  }
  assert.match(await p.textContent("#bbs-live"), /manually/);
  const paused = await calls("history-steady");
  await advance(40000);
  assert.equal(await calls("history-steady"), paused);
  await p.evaluate(() => {
    fixture.failHistory = false;
    document.querySelector("#bbs-refresh").click();
  });
  await advance(50);
  assert.equal(await calls("history-steady"), paused + 1);
  assert.match(await p.textContent("#bbs-live"), /Automatic/);
  console.log("PASS no overlapping history, automatic pause and manual recovery");

  for (const seconds of [true, false]) {
    const before = await calls("profile-steady");
    await p.evaluate(async seconds => {
      const original = window.fetch;
      const wait = seconds ? "25" : new Date(Date.now() + 26000).toUTCString();
      window.fetch = async () => new Response("", { status: seconds ? 429 : 503,
        headers: { "Retry-After": wait } });
      try { await testFetch("/auth/v1/user"); } finally { window.fetch = original; }
    }, seconds);
    await advance(10000);
    assert.equal(await p.locator("[data-message-id]").count(), 0);
    await p.evaluate(() => dispatchEvent(new Event("online")));
    await advance(13000);
    assert.equal(await calls("profile-steady"), before);
    await advance(4000);
    assert.equal(await p.locator("[data-message-id]").count(), 1);
  }
  console.log("PASS Retry-After seconds and date, fail-closed cooldown and recovery");
  await p.close();
}

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e); });
    page.setDefaultTimeout(5000);
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const file = url.pathname;
      if (url.href === "https://esm.sh/@supabase/supabase-js@2") {
        return route.fulfill({ contentType: "application/javascript", headers: { "access-control-allow-origin": "*" },
          body: "export const createClient = " + fakeClient.toString() });
      }
      if (url.href === "https://cdn.jsdelivr.net/npm/zmachine@0.3.0/dist/zmachine.esm.min.js") {
        return route.fulfill({ path: process.env.ZMACHINE_ESM,
          headers: { "access-control-allow-origin": "*" } });
      }
      if (url.origin !== origin) return route.abort();
      if (file === "/frame") return route.fulfill({ contentType: "text/html", body:
        '<button id="portal-sign-out">Sign out</button><iframe id="portal-chat-frame" src="/bbs.html"></iframe><script type="module" src="/assets/js/portal-auth-bridge.js"></script>' });
      if (/^\/(bbs\.html|assets\/js\/[\w-]+\.js|assets\/zork\/zork1\.z3)$/.test(file)) {
        return route.fulfill({ path: path.join(root, file) });
      }
      return route.abort();
    });
    await page.goto(origin + "/bbs.html");
    const change = id => page.evaluate(id => fixture.change(id), id);
    const visible = text => page.getByText(text, { exact: false }).first().waitFor();
    const absent = async text => assert.equal((await page.locator("body").innerText()).includes(text), false, text);
    const send = async text => {
      await page.fill("#bbs-input", text);
      await page.press("#bbs-input", "Enter");
    };
    await visible("Sign in for member chat");
    assert.equal(await page.evaluate(async () => {
      const original = window.fetch;
      window.fetch = (_, options) => options.cache;
      try { return await testFetch("/fake"); } finally { window.fetch = original; }
    }), "no-store");
    await send("guest attempt");
    await change("failure");
    await visible("Unable to verify membership");
    await absent("Complete profile");
    await change("disabled");
    await visible("profile is disabled");
    await page.evaluate(() => { fixture.profiles.new = null; });
    await change("new");
    await visible("Complete profile");
    assert.equal(await page.locator("#bbs-auth a").getAttribute("href"), "https://deckerd451.github.io/innovation-engine/");
    assert.deepEqual(await page.evaluate(() => fixture.calls.filter(k => !k.startsWith("profile-"))), []);
    await page.evaluate(() => {
      fixture.profiles.new = { name: "pending", onboarding_completed: false, profile_completed: false };
      fixture.change("pending-check");
    });
    await visible("history-pending-check");
    await change("new");
    await visible("Complete profile");
    await absent("history-pending-check");
    assert.equal(await page.evaluate(() => fixture.calls.includes("history-new")), false);
    await page.evaluate(() => { delete fixture.profiles.new; });
    await page.click("[data-recheck]");
    await visible("history-new");
    await visible("Historical label");
    await send("member message");
    await visible("member message");
    console.log("PASS visitor, disabled, profile completion, historical attribution and member send");

    await page.fill("#bbs-input", "secret draft");
    await page.click("[data-bbs-sign-out]");
    await visible("Sign in for member chat");
    await absent("history-new");
    await absent("online-new");
    assert.equal(await page.inputValue("#bbs-input"), "");
    await page.evaluate(() => fixture.change("short", 1));
    await visible("history-short");
    await visible("Sign in for member chat");
    await absent("history-short");
    console.log("PASS logout, expired session, draft clearing");

    for (const type of ["profile", "history", "presence", "send"]) {
      const key = type + "-admin";
      await page.evaluate(key => { fixture.holds[key] = true; fixture.change("admin"); }, key);
      if (type === "send") { await visible("history-admin"); await send("secret post"); }
      await page.waitForFunction(key => !!fixture.pending[key], key);
      await change("other");
      await visible("history-other");
      await page.evaluate(key => { fixture.pending[key](); delete fixture.holds[key]; }, key);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await absent("history-admin");
      await absent("online-admin");
      await absent("secret post");
      assert.equal(await page.locator("[data-delete-message]").count(), 0);
      await visible("history-other");
    }
    console.log("PASS stale profile, history, presence and send across account switches");

    await change("paged");
    await page.locator("#bbs-older").waitFor();
    await page.evaluate(() => {
      fixture.holds["older-paged"] = true;
    });
    await page.click("#bbs-older");
    await page.waitForFunction(() => !!fixture.pending["older-paged"]);
    await change("other");
    await visible("history-other");
    await page.evaluate(() => {
      fixture.pending["older-paged"]();
      window.dispatchEvent(new Event("online"));
    });
    await absent("older-paged");
    await absent("catchup-paged");
    console.log("PASS pending pagination and reconnect after switch");

    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await absent("history-other");
    await page.evaluate(() => {
      fixture.profiles.other = { is_disabled: true };
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await visible("profile is disabled");
    await absent("history-other");
    await page.evaluate(() => {
      fixture.profiles.broken = null;
      fixture.holds["profile-broken"] = true;
      fixture.change("broken");
    });
    await page.waitForFunction(() => !!fixture.pending["profile-broken"]);
    await page.evaluate(() => {
      fixture.change(null);
      fixture.pending["profile-broken"]();
    });
    await visible("Sign in for member chat");
    await absent("Complete profile");
    await page.click("#bbs-send");
    await visible("West of House");
    await send("/exit");
    assert.equal(await page.textContent("#bbs-send"), "Play Zork");
    console.log("PASS page restoration, stale onboarding and signed-out Zork");

    const logout = page.locator("[data-bbs-sign-out]");
    async function failLogout(kind) {
      await page.evaluate(kind => {
        fixture.failSignOut = kind;
        fixture.holds.logout = true;
      }, kind);
      await logout.click();
      await page.waitForFunction(() => !!fixture.pending.logout);
      assert.equal(await logout.count(), 1, "pending button must remain mounted");
      assert.equal(await logout.isDisabled(), true);
      assert.equal(await logout.textContent(), "Signing out…");
      await absent("history-player");
      await page.evaluate(() => {
        fixture.pending.logout();
        delete fixture.pending.logout;
      });
      await visible("Sign-out failed");
      assert.equal(await logout.textContent(), "Retry sign-out");
      assert.equal(await logout.isEnabled(), true);
      await absent("history-player");
    }

    await change("player");
    await visible("history-player");
    await page.fill("#bbs-input", "private draft");
    await failLogout("return");
    assert.equal(await page.inputValue("#bbs-input"), "");
    await logout.click();
    await visible("Sign in for member chat");
    assert.equal(await page.evaluate(() => fixture.session), null);
    console.log("PASS returned sign-out error, visible retry and successful logout");

    await change("player");
    await visible("history-player");
    await failLogout("reject");
    await page.evaluate(() => { fixture.holds["profile-player"] = true; });
    await page.click("[data-recheck]");
    await page.waitForFunction(() => !!fixture.pending["profile-player"]);
    await absent("history-player");
    await page.evaluate(() => {
      fixture.pending["profile-player"]();
      delete fixture.holds["profile-player"];
    });
    await visible("history-player");

    // A late failure must not replace the new account's controls.
    await page.evaluate(() => { fixture.failSignOut = "return"; });
    await logout.click();
    await page.waitForFunction(() => !!fixture.pending.logout);
    await change("successor");
    await visible("history-successor");
    await page.evaluate(() => {
      fixture.pending.logout();
      delete fixture.pending.logout;
    });
    await absent("Sign-out failed");
    await visible("history-successor");
    assert.equal(await logout.textContent(), "Sign out");
    console.log("PASS explicit revalidation and superseded sign-out");

    // A real game turn after each transition exercises delayed engine output.
    // Inspect textContent as well as the input so hidden DOM leaks fail too.
    async function assertCleared() {
      assert.doesNotMatch(await page.locator("#bbs-wrapper").textContent(),
        /history-player|online-player|private draft|private event|stale event/);
      assert.equal(await page.inputValue("#bbs-input"), "");
      for (const id of ["bbs-zork-note", "bbs-jump", "bbs-count"]) {
        assert.equal(await page.locator("#" + id).isHidden(), true, id);
        assert.equal(await page.textContent("#" + id), "", id);
      }
      assert.doesNotMatch(await page.title(), /^\(\d+\)/);
    }

    for (const scenario of ["logout", "expiry", "switch", "retry"]) {
      await page.evaluate(expiring => fixture.change("player", expiring ? 2 : 3600), scenario === "expiry");
      await visible("history-player");
      await send("zork");
      await visible("West of House");
      await page.evaluate(() => {
        fixture.extra = [{ id: 210, created_at: "2026-02-01T00:00:00Z", text: "private event" }];
        document.querySelector("#bbs-refresh").click();
      });
      await visible("1 new chat message");
      await page.fill("#bbs-input", "private draft");
      if (scenario === "logout") await logout.click();
      if (scenario === "switch") await change("successor");
      if (scenario === "retry") {
        await failLogout("reject");
        await assertCleared();
        await send("/chs");
        await visible("A signal resolves");
        await logout.click();
      }
      if (scenario === "switch") await visible("online-successor");
      else await visible("Sign in for member chat");
      await page.evaluate(() => {
        fixture.extra = [];
      });
      await assertCleared();
      await send("inventory");
      await visible("empty-handed");
      await assertCleared();
      await send("/exit");
      await visible("Exited ZORK mode");
      if (scenario === "switch") await visible("history-successor");
      else assert.equal(await page.locator("[data-message-id]").count(), 0);
      await assertCleared();
      console.log("PASS Zork session boundary:", scenario);
    }

    await page.goto(origin + "/frame");
    const child = page.frames().find(f => f.url().endsWith("/bbs.html"));
    await child.evaluate(() => fixture.change("embedded"));
    await child.getByText("history-embedded").waitFor();
    await page.click("#portal-sign-out");
    await child.getByText("history-embedded").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log("PASS embedded portal sign-out");
    await twoClients(context);
    await overload(context, false);
    await overload(context, true);
  } finally { await browser.close(); }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
