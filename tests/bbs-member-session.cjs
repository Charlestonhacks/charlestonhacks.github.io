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
    streams: [], calls: [], holds: {}, pending: {}, profiles: {},
    change(id, seconds = 3600) {
      state.session = id ? { user: { id }, expires_at: Date.now()/1000 + seconds } : null;
      state.notify(id ? "SIGNED_IN" : "SIGNED_OUT", state.session);
    },
    async result(key, data) {
      state.calls.push(key);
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
        response() {
          return table === "bbs_online_active"
            ? state.result("presence-" + id, [{ username: "online-" + id }])
            : state.result((this.kind || "history") + "-" + id,
                id === "paged" && !this.kind
                  ? Array.from({ length: 150 }, (_, i) => ({ ...row, id: i + 1 }))
                  : [{ ...row, id: 999, text: (this.kind || "history") + "-" + id }]);
        },
        upsert() {}, eq() { return this; }, order() { return this; },
        lt() { this.kind = "older"; return this; },
        gte() { this.kind = "catchup"; return this; },
        is(column, value) {
          if (column !== "channel_id" || value !== null) throw Error("missing channel filter");
          return this;
        },
        maybeSingle() {
          return state.result("profile-" + id, state.profiles[id] === undefined
            ? { name: id, is_disabled: id === "disabled", user_role: id === "admin" ? "Admin" : "Member" }
            : state.profiles[id]);
        },
        insert(value) { this.post = value; return this; },
        single() { return state.result("send-" + id, { ...row, ...this.post, id: 99 }); },
        limit() { return this; }
      };
    },
    channel() {
      const stream = {
        on(type, filter, callback) { this[filter.event] = callback; return this; },
        subscribe(fn) { this.status = fn; fn("SUBSCRIBED"); return this; }
      };
      state.streams.push(stream);
      return stream;
    },
    removeChannel(stream) { stream.closed = true; }
  };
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
    await page.evaluate(() => {
      if (!fixture.streams[0].closed) throw Error("channel still active");
      fixture.streams[0].INSERT({ new: { id: 901, channel_id: null, text: "obsolete" } });
    });
    await absent("obsolete");
    await page.evaluate(() => fixture.change("short", 1));
    await visible("history-short");
    await visible("Sign in for member chat");
    await absent("history-short");
    console.log("PASS logout, expired session, stale stream and draft clearing");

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
      fixture.holds["older-paged"] = fixture.holds["catchup-paged"] = true;
      const channel = fixture.streams.at(-1);
      channel.status("CLOSED");
      channel.status("SUBSCRIBED");
    });
    await page.click("#bbs-older");
    await page.waitForFunction(() => !!fixture.pending["older-paged"]);
    await change("other");
    await visible("history-other");
    await page.evaluate(() => {
      fixture.pending["older-paged"]();
      fixture.pending["catchup-paged"]();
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
        fixture.previous = fixture.streams.at(-1);
        fixture.previous.INSERT({ new: { id: 210, channel_id: null, text: "private event" } });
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
        if (!fixture.previous.closed) throw Error("old stream retained");
        fixture.previous.INSERT({ new: { id: 211, channel_id: null, text: "stale event" } });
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
  } finally { await browser.close(); }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
