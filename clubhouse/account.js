/**
 * clubhouse/account.js
 * Sign in, sign out and return, inside the Clubhouse. Reuses the site's
 * shared Supabase client and the same Google / GitHub sign-in that the BBS
 * and the member portal use: same accounts, nothing new to register.
 *
 * The round trip
 *   1. The Clubhouse starts sign-in (PKCE, like the rest of the site) and
 *      leaves a short-lived note that it did.
 *   2. The provider returns to https://charlestonhacks.com/bbs.html, the only
 *      address on this site that the project's sign-in settings accept
 *      (verified read-only, 14 Dec 2026). A tiny script at the very top of
 *      bbs.html sees the Clubhouse note and forwards the one-time code here
 *      before the BBS loads.
 *   3. The Clubhouse exchanges the code for a session (the PKCE verifier is in
 *      this browser's storage), removes the code from the address bar and
 *      carries on. The game's progress and room are in localStorage and are
 *      untouched.
 *
 * Sign-out ends this browser's session only (scope "local"), the same as the
 * BBS and the portal. Presence leaves first, while the token still works.
 */

export const RETURN_KEY = 'ch:clubhouse-return';
export const RETURN_WINDOW_MS = 10 * 60 * 1000;
export const CALLBACK_PATH = '/bbs.html';
export const PROVIDERS = Object.freeze({ google: 'Google', github: 'GitHub' });

export function createAccount({
  loadClient = () => import('/assets/js/supabaseClient.js'),
  win = window,
  now = () => Date.now(),
} = {}) {
  let client = null;
  const getClient = async () => { if (!client) client = (await loadClient()).supabase; return client; };
  const store = {
    set: (v) => { try { win.localStorage.setItem(RETURN_KEY, v); } catch (_) {} },
    get: () => { try { return win.localStorage.getItem(RETURN_KEY); } catch (_) { return null; } },
    clear: () => { try { win.localStorage.removeItem(RETURN_KEY); } catch (_) {} },
  };

  return {
    /** Start sign-in with an existing account. Resolves only on failure (on success the page navigates away). */
    async signIn(provider) {
      if (!Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) return { ok: false, reason: 'provider' };
      store.set(String(now()));
      try {
        const sb = await getClient();
        const { data, error } = await sb.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: new URL(CALLBACK_PATH, win.location.origin).toString(),
            skipBrowserRedirect: true,
            // Let people pick which Google account, so switching accounts is easy.
            ...(provider === 'google' ? { queryParams: { prompt: 'select_account' } } : {}),
          },
        });
        if (error) throw error;
        if (!data || typeof data.url !== 'string' || !/^https:\/\//.test(data.url)) throw new Error('no sign-in address');
        win.location.assign(data.url);
        return { ok: true };
      } catch (_) {
        store.clear();
        return { ok: false, reason: 'start' };
      }
    },

    /**
     * Finish a sign-in that was forwarded here, if any. Always removes sign-in
     * parameters from the address bar. Returns 'signed-in', 'failed',
     * 'cancelled' or null (nothing to do).
     */
    async completeFromUrl() {
      const url = new URL(win.location.href);
      const code = url.searchParams.get('code');
      const failed = url.searchParams.has('error') || url.searchParams.has('error_description');
      store.clear(); // a note older than this page load is never reused
      if (!code && !failed) return null;
      const SIGN_IN_PARAMS = ['code', 'error', 'error_code', 'error_description', 'state'];
      const kept = new URLSearchParams([...url.searchParams].filter(([k]) => !SIGN_IN_PARAMS.includes(k))).toString();
      try { win.history.replaceState(win.history.state, '', url.pathname + (kept ? '?' + kept : '') + url.hash); } catch (_) {}
      if (!code) return 'cancelled';
      try {
        const sb = await getClient();
        const { error } = await sb.auth.exchangeCodeForSession(code);
        return error ? 'failed' : 'signed-in';
      } catch (_) {
        return 'failed';
      }
    },

    /** End this browser's session. `before` runs first (presence leaves while the token still works). */
    async signOut(before) {
      try { if (before) await before(); } catch (_) {}
      try {
        const sb = await getClient();
        const { error } = await sb.auth.signOut({ scope: 'local' });
        return error ? 'failed' : 'signed-out';
      } catch (_) {
        return 'failed';
      }
    },
  };
}

/**
 * The forwarding rule used at the top of bbs.html, kept here so it is tested.
 * Returns the Clubhouse address to go to, or null to let the BBS load as usual.
 */
export function forwardTarget(search, note, nowMs) {
  const t = Number(note);
  if (!t || !(nowMs - t >= 0 && nowMs - t < RETURN_WINDOW_MS)) return null;
  if (!/[?&](code|error|error_description)=/.test(search || '')) return null;
  return '/clubhouse/' + search;
}
