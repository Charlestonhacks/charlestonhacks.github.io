#!/usr/bin/env python3
"""Clubhouse moderation panel (/clubhouse/moderate/) in Chromium against the
in-page fake Supabase from clubhouse_preview.py. Not run in CI. The server's
moderator authorization is tested in innovation-engine (local Supabase stack).
Serve the repo root first: python3 -m http.server 3000
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402

check = cp.check
MEMBER = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}},
          'tables': {'community': {'name': 'Ada Test', 'is_disabled': False}}, 'presence': {'social': True, 'rooms': {}}}
REPORTS = """[
  { id: 'r1', status: 'open', reason: 'harassment', note: 'kept <b>doing</b> it', reported_at: '2026-12-15T01:00:00Z', sender: 'Mallory <img src=x onerror=window.__x=1>',
    sender_id: 'cccccccc-0000-4000-8000-00000000000c', reporter: 'Ben Franklin', room: 'lounge', kind: 'say', text: '<script>window.__x=1</script> [[win|restart]] rude words',
    to: null, sent_at: '2026-12-15T00:59:00Z', still_live: true, reports_about_sender_30d: 2, silenced_until: null, delete_after: '2027-03-15T01:00:00Z' },
  { id: 'r2', status: 'open', reason: 'spam', note: null, reported_at: '2026-12-15T01:05:00Z', sender: 'Spammy', sender_id: 'dddddddd-0000-4000-8000-00000000000d',
    reporter: 'Cy Twombly', room: 'roof', kind: 'wave', text: null, to: 'Ben Franklin', sent_at: '2026-12-15T01:04:00Z', still_live: false, reports_about_sender_30d: 1, silenced_until: null, delete_after: '2027-03-15T01:05:00Z' }
]"""
FAKE = """
window.__calls = [];
window.__mod = { moderator: %s, open: %s, recent: [{ id: 'r0', status: 'dismissed', reason: 'other', note: null, reported_at: '2026-12-10T01:00:00Z', sender: 'Old', reporter: 'Ben Franklin',
  room: 'porch', kind: 'say', text: 'old thing', to: null, sent_at: '2026-12-10T00:59:00Z', still_live: false, reports_about_sender_30d: 1, silenced_until: null,
  action: 'dismiss', resolved_at: '2026-12-10T02:00:00Z', resolved_by: 'Ada Test', resolution_note: 'fine', delete_after: '2027-01-09T02:00:00Z' }] };
window.__socialCall = (fn, args) => {
  window.__calls.push({ fn, args });
  const M = window.__mod;
  if (fn === 'clubhouse_social_moderation') return { data: M.moderator ? { moderator: true, social_enabled: false, reports_enabled: true, open: M.open.length, oldest_open: M.open[0] && M.open[0].reported_at,
    moderators: ['Ada Test', 'Backup Admin'], silences: [{ member: 'eeeeeeee-0000-4000-8000-00000000000e', name: 'Grumpy', until: '2026-12-16T01:00:00Z', reason: 'spam' }] } : { moderator: false }, error: null };
  if (!M.moderator) return { data: null, error: { code: '42501', message: 'Moderators only' } };
  if (fn === 'clubhouse_social_mod_reports') return { data: args.p_status === 'open' ? M.open : M.recent, error: null };
  if (fn === 'clubhouse_social_mod_act') { M.open = M.open.filter((r) => r.id !== args.p_report); return { data: { ok: true }, error: null }; }
  if (fn === 'clubhouse_social_mod_lift') return { data: { ok: true }, error: null };
  return { data: null, error: { message: 'unexpected' } };
};
"""


def panel(b, fake, moderator, mobile=False):
    ctx, page, errors, outside = cp.page_for(b, fake, mobile=mobile)
    ctx.add_init_script(FAKE % ('true' if moderator else 'false', REPORTS))
    page.on('dialog', lambda d: d.accept())
    page.goto(cp.BASE + '/clubhouse/moderate/'); page.wait_for_timeout(900)
    return ctx, page, errors, outside


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()
        # Not signed in.
        ctx, page, errors, outside = panel(b, {'session': None, 'tables': {}, 'presence': {'social': True, 'rooms': {}}}, False)
        check(page.locator('#panel').is_hidden() and 'Sign in at the Clubhouse first' in page.inner_text('#state'), 'signed out: nothing shown, told to sign in at the Clubhouse')
        check(page.locator('meta[name=robots][content="noindex, nofollow"]').count() == 1, 'not indexed')
        ctx.close()
        # Signed in, not a moderator.
        ctx, page, errors, outside = panel(b, MEMBER, False)
        fns = [c['fn'] for c in page.evaluate('window.__calls')]
        check(page.locator('#panel').is_hidden() and 'isn\'t one' in page.inner_text('#state') and fns == ['clubhouse_social_moderation'], f'a member who is not a moderator sees nothing and fetches no reports: {fns}')
        check(page.locator('blockquote').count() == 0 and 'rude' not in page.content(), 'no report content reaches the page')
        ctx.close()
        # Moderator.
        ctx, page, errors, outside = panel(b, MEMBER, True)
        check(page.locator('#panel').is_visible() and 'Talk: off · Reports: on · 2 open' in page.inner_text('#switches'), 'moderator sees the switches and the count')
        check(page.inner_text('#openTitle') == 'Open reports (2)' and page.locator('#open article').count() == 2, 'pending reports listed')
        c1 = page.locator('#open article').first
        t = c1.inner_text()
        check('Harassment' in t and 'Ben Franklin' in t and 'Lounge' in t and 'still on screens' in t and '2 reports about' in t and 'deleted automatically by' in t, 'reason, reporter, room, status, history and deletion date')
        check(c1.locator('blockquote').inner_text() == '<script>window.__x=1</script> [[win|restart]] rude words' and c1.locator('img, script').count() == 0 and not page.evaluate('window.__x'), 'reported content and names are shown as plain text')
        check("Reporter's note: kept <b>doing</b> it" in t, 'the reporter\'s note, as text')
        check('waved to Ben Franklin' in page.locator('#open article').nth(1).inner_text() and 'already expired' in page.locator('#open article').nth(1).inner_text(), 'waves and expired messages are labelled')
        check([x.inner_text() for x in c1.locator('.actions button').all()] == ['Dismiss', 'Remove message', 'Remove + silence 1 day', 'Remove + silence 7 days'], 'dismiss, remove and silence actions')
        c1.locator('input').fill('second time this week')
        c1.locator('button', has_text='Remove + silence 7 days').click(); page.wait_for_timeout(500)
        acts = [c for c in page.evaluate('window.__calls') if c['fn'] == 'clubhouse_social_mod_act']
        check(acts == [{'fn': 'clubhouse_social_mod_act', 'args': {'p_report': 'r1', 'p_action': 'silence_7d', 'p_note': 'second time this week'}}], f'silence sends the report, action and note: {acts}')
        check(page.locator('#open article').count() == 1 and 'Removed, silenced 7 days.' in page.inner_text('#notice'), 'the list refreshes after acting')
        page.locator('#open article button', has_text='Dismiss').click(); page.wait_for_timeout(500)
        check('Nothing to review.' in page.inner_text('#open'), 'empty state')
        page.locator('#silences button', has_text='Lift now').click(); page.wait_for_timeout(400)
        check([c['args'] for c in page.evaluate('window.__calls') if c['fn'] == 'clubhouse_social_mod_lift'] == [{'p_member': 'eeeeeeee-0000-4000-8000-00000000000e'}], 'lift a silence')
        page.locator('#recentBox summary').click(); page.wait_for_timeout(400)
        check('Dismissed by Ada Test' in page.inner_text('#recent') and 'note: fine' in page.inner_text('#recent'), 'recently resolved, with who and the note')
        check('Moderators: Ada Test, Backup Admin.' in page.inner_text('#moderators'), 'lists the moderators')
        check(not errors and not outside, f'no page errors or outside requests: {errors[:2]} {outside[:2]}')
        ctx.close()
        # Framed by another page: refuses to render.
        ctx, page, errors, outside = panel(b, MEMBER, True)
        page.goto(cp.BASE + '/'); page.evaluate("document.body.innerHTML = '<iframe id=f src=/clubhouse/moderate/ width=800 height=600></iframe>'"); page.wait_for_timeout(1500)
        fr = page.frame_locator('#f')
        check(fr.locator('#panel').is_hidden() and 'Open this page directly' in fr.locator('#state').inner_text(), 'inside a frame the panel refuses to render')
        ctx.close()
        # Phone.
        ctx, page, errors, outside = panel(b, MEMBER, True, mobile=True)
        check(page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'iPhone: no sideways scrolling')
        check(all(x.bounding_box()['height'] >= 40 for x in page.locator('#open article').first.locator('button').all()), 'iPhone: buttons are tappable')
        ctx.close()
        b.close()
    print(f'\n{len(cp.FAILS)} failure(s)')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
