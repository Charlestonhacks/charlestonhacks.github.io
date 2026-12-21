/**
 * clubhouse/account.js
 * Sign in, sign out and return, inside the Clubhouse. Reuses the site's
 * shared Supabase client and the same Google / GitHub sign-in that the BBS
 * and the member portal use: same accounts, nothing new to register.
 *
 * The round trip
 *   1. The Clubhouse starts sign-in (PKCE, like the rest of the site); the
 *      provider returns to https://charlestonhacks.com/clubhouse/ itself, an
 *      exact address on the project's sign-in redirect allowlist.
 *   2. The Clubhouse exchanges the one-time code for a session (the PKCE
 *      verifier is in this browser's storage), removes the code from the
 *      address bar and carries on. The game's progress and room are in
 *      localStorage and are untouched.
 *
 * Sign-out ends this browser's session only (scope "local"), the same as the
 * BBS and the portal. Presence leaves first, while the token still works.
 */

export const CALLBACK_PATH = '/clubhouse/';
export const PROVIDERS = Object.freeze({ google: 'Google', github: 'GitHub' });

// An explicit Guestbook sign-in may return to the book in this tab. Store only
// a time, never a name, message, token, provider or arbitrary redirect URL.
const GUESTBOOK_RETURN = 'ch:clubhouse:guestbook-return';
const RETURN_TTL = 15 * 60_000;
export function rememberGuestbookReturn(storage, requested, now = Date.now()) {
  try {
    if (requested) storage.setItem(GUESTBOOK_RETURN, String(now));
    else storage.removeItem(GUESTBOOK_RETURN);
  } catch (_) { /* sign-in still works if storage is unavailable */ }
}
export function takeGuestbookReturn(storage, result, now = Date.now()) {
  try {
    const raw = storage.getItem(GUESTBOOK_RETURN);
    storage.removeItem(GUESTBOOK_RETURN);
    if (result !== 'signed-in' || !raw) return false;
    const age = now - Number(raw);
    return Number.isFinite(age) && age >= 0 && age <= RETURN_TTL;
  } catch (_) { return false; }
}

export function createAccount({
  loadClient = () => import('/assets/js/supabaseClient.js?v=20261221o'),
  win = window,
} = {}) {
  let client = null;
  const getClient = async () => { if (!client) client = (await loadClient()).supabase; return client; };
  return {
    /** Start sign-in with an existing account. Resolves only on failure (on success the page navigates away). */
    async signIn(provider) {
      if (!Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) return { ok: false, reason: 'provider' };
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
        return { ok: false, reason: 'start' };
      }
    },

    /**
     * Finish a sign-in that returned here, if any. Always removes sign-in
     * parameters from the address bar. Returns 'signed-in', 'failed',
     * 'cancelled' or null (nothing to do).
     */
    async completeFromUrl() {
      const url = new URL(win.location.href);
      const code = url.searchParams.get('code');
      const failed = url.searchParams.has('error') || url.searchParams.has('error_description');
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
