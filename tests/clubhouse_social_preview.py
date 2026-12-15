#!/usr/bin/env python3
"""Clubhouse social (Phase 1) in Chromium, against the in-page fake Supabase
from clubhouse_preview.py with a fake social server (no network).

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_social_preview.py
Not run in CI. The server rules themselves are tested in innovation-engine
(scripts/tests/clubhouse-social, on a local Supabase stack).
"""
import json
import re
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402

check = cp.check
MEMBER = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}},
          'tables': {'community': {'name': 'Ada Test', 'is_disabled': False}, 'published_community_needs': []},
          'presence': {'social': True, 'rooms': {'porch': ['Doug Hamilton', 'Descartes']}}}
# The fake send/block/report: records calls, echoes your messages back through the next sync.
FAKE_CALLS = """
window.__calls = [];
window.__socialCall = (fn, args) => {
  window.__calls.push({ fn, args });
  const T = window.__talk = window.__talk || { msgs: [], next: 1, removed: [] };
  if (window.__refuse) return { data: { ok: false, reason: window.__refuse }, error: null };
  if (fn === 'clubhouse_social_send') {
    const people = window.__fake.presence.rooms.porch || [];
    let to = null;
    if (args.p_target) { const hit = people.filter((n) => n.toLowerCase().startsWith(args.p_target.toLowerCase())); if (hit.length !== 1) return { data: { ok: false, reason: hit.length ? 'ambiguous' : 'not_here' }, error: null }; to = hit[0]; }
    T.msgs.push({ id: T.next++, room: 'porch', kind: args.p_kind, name: 'Ada Test', you: true, text: args.p_text, to, to_you: false, r: 'b'.repeat(32), t: Date.now() });
    return { data: { ok: true, id: T.next - 1 }, error: null };
  }
  if (fn === 'clubhouse_social_block') return { data: { ok: true, name: args.p_name || 'Descartes' }, error: null };
  if (fn === 'clubhouse_social_blocks') return { data: [{ handle: '11111111-1111-4111-8111-111111111111', name: 'Descartes' }], error: null };
  if (fn === 'clubhouse_social_unblock') return { data: { ok: true }, error: null };
  if (fn === 'clubhouse_social_report') return { data: { ok: true, blocked: !!args.p_block }, error: null };
  return { data: null, error: { message: 'unexpected' } };
};
window.__from = (name, extra) => { const T = window.__talk = window.__talk || { msgs: [], next: 1, removed: [] };
  T.msgs.push(Object.assign({ id: T.next++, room: 'porch', kind: 'say', name, you: false, text: 'hello', to: null, to_you: false, r: 'c'.repeat(32), t: Date.now() }, extra || {})); return T.next - 1; };
"""


def text(page):
    return re.sub(r'\n{2,}', '\n', re.sub(r'\n?\(real member\)\n?', '', cp.out_text(page)))


def calls(page, fn=None):
    return [c for c in page.evaluate('window.__calls') if fn is None or c['fn'] == fn]


def open_page(b, fake=MEMBER, mobile=False):
    ctx, page, errors, outside = cp.page_for(b, fake, mobile=mobile)
    page.evaluate(FAKE_CALLS)
    return ctx, page, errors, outside


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors, outside = open_page(b)
        cp.type_cmds(page, ['sam', 'skip'])
        check(page.locator('#chips .chip-real').count() == 0, 'no talk chips before you are visible')
        cp.type_cmds(page, ['say hello'])
        check(not calls(page, 'clubhouse_social_send'), 'SAY before opting in sends nothing')
        check('Only the characters heard that' in text(page), 'and explains how to be heard')

        page.click('#presenceBtn'); page.wait_for_timeout(700)
        check([c.text_content() for c in page.locator('#chips .chip-real').all()] == ['WAVE', 'SAY…'], 'WAVE and SAY… chips appear when real members are here')

        t0 = text(page)
        check(t0.count('You can talk with the real members here') == 1 and 'disappear after 10 minutes' in t0, 'the first time talking is possible, members are told how it works')
        cp.type_cmds(page, ['talk rules'])
        t0 = text(page)
        check('TALKING WITH REAL MEMBERS' in t0 and 'deleted 30 days after they\'re dealt with, and after 90 days at the latest' in t0, 'TALK RULES explains retention and reporting')
        page.click('#presence button[data-c="talk rules"]')
        check(text(page).count('TALKING WITH REAL MEMBERS') == 2, 'How talking works in the panel shows the same')
        cp.type_cmds(page, ['real'])
        check('Talking: WAVE and SAY reach the visible members in your room. Messages are deleted after 10 minutes' in text(page), 'REAL describes talking when it is on')
        cp.type_cmds(page, ['Say Hi Doug, (nice) to see you!']); page.wait_for_timeout(600)
        sent = calls(page, 'clubhouse_social_send')
        check(len(sent) == 1 and sent[0]['args']['p_kind'] == 'say' and sent[0]['args']['p_text'] == 'Hi Doug, (nice) to see you!' and 'p_name' not in sent[0]['args'] and sent[0]['args']['p_session'],
              f'SAY sends the text as typed, with the session and no name: {sent}')
        check('You say, “Hi Doug, (nice) to see you!”' in text(page), 'your line appears once the server confirms it')
        syncs = [c for c in page.evaluate('window.__rpc') if c['fn'] == 'clubhouse_social_sync']
        check(syncs[-1]['args'].get('p_after', 0) >= 1, 'the next sync carries the cursor')

        doug = page.evaluate("""window.__from('[[Win|restart]] Doug Hamilton', { text: '<img src=x onerror=window.__x=1> {box} ((x|bbs)) \\u202eevil' })""")
        page.wait_for_timeout(3600)
        t = text(page)
        check('Win|restart Doug Hamilton● says, “<img src=x onerror=window.__x=1> {box} ((x|bbs)) evil”' in t, f'member text and names render as plain text: {t[-200:]!r}')
        line = page.locator('#out p.real-say').last
        check(line.locator('img, a, button.k').count() == 0 and not page.evaluate('window.__x'), 'no markup, links or game buttons from member text')
        check(line.locator('.realmark').evaluate('e => getComputedStyle(e).color') == 'rgb(125, 255, 138)', 'real member names carry the green ●')
        check(line.evaluate('e => getComputedStyle(e).borderLeftStyle') == 'solid', 'member speech is set apart from the characters')

        syncs = [c['at'] for c in page.evaluate('window.__rpc') if c['fn'] == 'clubhouse_social_sync']
        page.wait_for_timeout(6500)
        syncs2 = [c['at'] for c in page.evaluate('window.__rpc') if c['fn'] == 'clubhouse_social_sync'][len(syncs):]
        gaps = [b2 - a2 for a2, b2 in zip(syncs2, syncs2[1:])]
        check(len(syncs2) >= 2 and all(2800 <= g <= 4000 for g in gaps), f'while talking, the refresh is every 3 s: {gaps}')

        # The ⋯ menu: report (with receipt) and block.
        line.locator('.msg-more').click()
        menu = [x.text_content() for x in line.locator('.msg-menu button').all()]
        check(menu == ['Wave back', 'Mute', 'Block', 'Report'], f'⋯ opens Wave back, Mute, Block, Report: {menu}')
        check(all(x.bounding_box()['height'] >= 36 for x in line.locator('.msg-menu button').all()), 'menu buttons are large enough to tap')
        line.locator('.msg-menu button', has_text='Report').click()
        check('goes to the CharlestonHacks moderators and is deleted within 90 days' in line.locator('.msg-menu').inner_text(), 'reporting says what happens to the copy')
        line.locator('.msg-menu button', has_text='Spam').click()
        line.locator('.msg-menu button', has_text='Report and block').click(); page.wait_for_timeout(300)
        rep = calls(page, 'clubhouse_social_report')
        check(len(rep) == 1 and rep[0]['args']['p_reason'] == 'spam' and rep[0]['args']['p_receipt'] == 'c' * 32 and rep[0]['args']['p_block'] is True, f'report sends the message id, its receipt, the reason: {rep}')
        check('reported to the CharlestonHacks moderators' in text(page) and page.locator(f'#out p.real-say[data-msg="{doug}"]').count() == 0, 'thanks, and the blocked member\'s line is gone')

        desc = page.evaluate("window.__from('Descartes', { text: 'cogito' })"); page.wait_for_timeout(3600)
        d = page.locator('#out p.real-say', has_text='cogito').last
        d.locator('.msg-more').click(); d.locator('.msg-menu button', has_text='Block').click(); page.wait_for_timeout(300)
        blk = calls(page, 'clubhouse_social_block')
        check(len(blk) == 1 and blk[0]['args']['p_receipt'] == 'c' * 32 and blk[0]['args']['p_message'] == desc, f'Block from the menu sends the message and receipt: {blk}')
        check('Blocked Descartes' in text(page) and 'they aren\'t told' in text(page), 'blocking says what it does')

        cp.type_cmds(page, ['blocks']); page.wait_for_timeout(300)
        check('Blocked (only you can see this list): Descartes●' in text(page), 'BLOCKS lists your blocks')
        cp.type_cmds(page, ['unblock desc']); page.wait_for_timeout(300)
        check(calls(page, 'clubhouse_social_unblock')[-1]['args'] == {'p_handle': '11111111-1111-4111-8111-111111111111'} and 'Unblocked Descartes' in text(page), 'UNBLOCK name')

        # MUTE is local to this tab.
        n_calls = len(calls(page))
        cp.type_cmds(page, ['mute doug'])
        page.evaluate("window.__from('Doug Hamilton', { text: 'are you there' })"); page.wait_for_timeout(3600)
        check('are you there' not in text(page) and len(calls(page)) == n_calls and 'Muted Doug Hamilton for this visit' in text(page), 'MUTE hides that member here, with no server call')
        cp.type_cmds(page, ['unmute doug'])

        # WAVE and WAVE TO.
        cp.type_cmds(page, ['wave to doug']); page.wait_for_timeout(600)
        check(calls(page, 'clubhouse_social_send')[-1]['args'] == {'p_session': sent[0]['args']['p_session'], 'p_kind': 'wave', 'p_text': None, 'p_target': 'doug'}, 'WAVE TO sends the typed name for the server to resolve')
        check('You wave to Doug Hamilton●.' in text(page), 'WAVE TO line')
        page.evaluate("window.__from('Doug Hamilton', { kind: 'wave', text: null, to: 'Ada Test', to_you: true })"); page.wait_for_timeout(3600)
        check('Doug Hamilton● waves to you.' in text(page) and page.locator('#out p.real-say.to-you').count() >= 1, 'a wave to you is highlighted')
        page.click('#chips button.chip-real[data-c="wave"]'); page.wait_for_timeout(600)
        check(calls(page, 'clubhouse_social_send')[-1]['args']['p_target'] is None and 'You wave.' in text(page), 'the WAVE chip waves to the room')

        # Refusals read as plain explanations.
        page.evaluate("window.__refuse = 'slow_down'"); cp.type_cmds(page, ['say again']); page.wait_for_timeout(300)
        check('Give it a few seconds' in text(page), 'a refusal is explained')
        page.evaluate("window.__refuse = null")

        # Saved adventure holds no conversation.
        saved = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('ch:clubhouse')).map(k => localStorage.getItem(k)).join('|')")
        check(saved and 'nice' not in saved and 'cogito' not in saved and 'Doug' not in saved, 'nothing said is saved with the adventure')

        # Hiding clears every member line.
        page.click('#presenceBtn'); page.wait_for_timeout(500)
        check(page.locator('#out .has-real').count() == 0 and 'cogito' not in cp.out_text(page) and 'nice' not in cp.out_text(page), 'hiding yourself clears the conversation from the window')
        check(page.locator('#chips .chip-real').count() == 0, 'and the talk chips go away')
        check(not errors and not outside, f'no page errors or outside requests: {errors[:2]} {outside[:2]}')
        ctx.close()

        # Visitors: no talking, the characters still answer.
        ctx, page, errors, outside = open_page(b, {'session': None, 'tables': {'published_community_needs': []}, 'presence': {'social': True, 'rooms': {}}})
        cp.type_cmds(page, ['sam', 'skip', 'say hello', 'block doug'])
        t = text(page)
        check(not page.evaluate('window.__calls').__len__() and 'Only signed-in members can talk to other members here' in t, 'visitors cannot talk to members, and are told why')
        ctx.close()

        # Social switched off on the server: nothing changes for presence; SAY is just the game.
        off = json.loads(json.dumps(MEMBER)); off['presence']['socialOff'] = True
        ctx, page, errors, outside = open_page(b, off)
        cp.type_cmds(page, ['sam', 'skip']); page.click('#presenceBtn'); page.wait_for_timeout(700)
        cp.type_cmds(page, ['say hi'])
        check(not calls(page, 'clubhouse_social_send') and page.locator('#chips .chip-real').count() == 0, 'switched off on the server: no sends, no talk chips')
        check('Doug Hamilton● is here' in text(page) or 'Real members here' in text(page), 'presence still works')
        cp.type_cmds(page, ['real'])
        check('Talking: WAVE' not in text(page) and 'You can talk with' not in text(page), 'switched off: nothing tells members they can talk')
        ctx.close()

        # iPhone-sized: SAY… opens the keyboard with "say " ready.
        ctx, page, errors, outside = open_page(b, MEMBER, mobile=True)
        cp.type_cmds(page, ['sam', 'skip'])
        page.tap('#panelBtn'); page.wait_for_timeout(300); page.tap('#presenceBtn'); page.tap('#panelBtn'); page.wait_for_timeout(800)
        page.tap('#chips button[data-say]')
        check(page.evaluate("document.activeElement.id") == 'cmd' and page.input_value('#cmd') == 'say ', 'iPhone: SAY… focuses the command line with "say "')
        page.keyboard.type('from my phone'); page.keyboard.press('Enter'); page.wait_for_timeout(700)
        check('You say, “from my phone”' in text(page), 'iPhone: the line appears')
        page.evaluate("window.__from('Doug Hamilton', { text: 'hi phone' })"); page.wait_for_timeout(3600)
        l = page.locator('#out p.real-say', has_text='hi phone').last
        box = l.locator('.msg-more').bounding_box()
        check(box and box['width'] >= 36 and box['height'] >= 32, f'iPhone: the ⋯ button is tappable {box}')
        check(page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'iPhone: no sideways scrolling')
        check(not errors, f'iPhone: no page errors {errors[:2]}')
        ctx.close()
        b.close()
    print(f'\n{len(cp.FAILS)} failure(s)')
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
