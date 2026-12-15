#!/usr/bin/env python3
"""The Workshop (Innovation Engine in the Clubhouse) in Chromium, against the
in-page fake Supabase from clubhouse_preview.py with a fuller query builder
that records every call (no network).

Serve the repo root first:   python3 -m http.server 3000
Then run:                    python3 tests/clubhouse_workshop_preview.py [--shots DIR]
Not run in CI. The exact database calls are unit-tested in clubhouse-workshop.test.mjs.
"""
import argparse
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import clubhouse_preview as cp  # noqa: E402

check = cp.check
ME = '11111111-1111-4111-8111-111111111111'
GRACE = '55555555-5555-4555-8555-555555555555'
P1, P2, P3, O1 = ('22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333',
                  '66666666-6666-4666-8666-666666666666', '44444444-4444-4444-8444-444444444444')

# A query builder that logs every chain and answers from window.__fake.ws.
BUILDER = r"""
    from(table) {
      window.__tables.push(table);
      const call = { table, ops: [] }; (window.__ws = window.__ws || []).push(call);
      const W = F.ws || {};
      const answer = () => {
        if (F.fail) return { data: null, error: new Error('down') };
        const ins = call.ops.find((o) => o[0] === 'insert');
        if (ins) { (window.__writes = window.__writes || []).push({ table, row: ins[1] }); if (W.refuse && W.refuse[table]) return { data: null, error: W.refuse[table] };
          if (table === 'bbs_messages') { const row = { id: 5000 + window.__writes.length, user_id: (F.session && F.session.user && F.session.user.id) || null, created_at: new Date().toISOString(), ...ins[1] }; (W.bbs_messages = W.bbs_messages || []).push(row); return { data: row, error: null }; }
          return { data: { id: '77777777-7777-4777-8777-777777777777', title: ins[1].title }, error: null }; }
        if (call.ops.some((o) => o[0] === 'maybeSingle')) { const u = (F.session && F.session.user && F.session.user.id) || ''; return { data: table === 'community' ? ((F.profiles && F.profiles[u]) || F.tables.community || null) : null, error: null }; }
        if (table === 'community') return { data: W.people || [], error: null };
        if (table === 'bbs_messages') { // filtered like PostgREST: eq / is / gte / gt / lt, then order and limit
          let rows = (W.bbs_messages || []).slice();
          for (const [op, k, v] of call.ops) {
            if (op === 'eq') rows = rows.filter((r) => r[k] === v);
            if (op === 'is') rows = rows.filter((r) => (r[k] ?? null) === v);
            if (op === 'gte') rows = rows.filter((r) => r[k] >= v);
            if (op === 'gt') rows = rows.filter((r) => r[k] > v);
            if (op === 'lt') rows = rows.filter((r) => r[k] < v);
            if (op === 'or') { // the Guestbook's (created_at, id) cursor
              const m = k.match(/^created_at\.(lt|gt)\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.(lt|gt|gte)\.(\d+)\)$/);
              if (m) rows = rows.filter((r) => (m[1] === 'lt' ? r.created_at < m[2] : r.created_at > m[2]) || (r.created_at === m[2] && (m[3] === 'lt' ? r.id < +m[4] : m[3] === 'gt' ? r.id > +m[4] : r.id >= +m[4])));
            }
          }
          const ord = call.ops.find((o) => o[0] === 'order');
          if (ord) rows.sort((x, y) => ((x[ord[1]] < y[ord[1]] ? -1 : x[ord[1]] > y[ord[1]] ? 1 : 0) || x.id - y.id) * (ord[2] && ord[2].ascending === false ? -1 : 1));
          const lim = call.ops.find((o) => o[0] === 'limit');
          return { data: lim ? rows.slice(0, lim[1]) : rows, error: null };
        }
        return { data: (W[table] ?? F.tables[table] ?? []), error: null };
      };
      const chain = new Proxy({}, { get(_, k) {
        if (k === 'then') return (res, rej) => new Promise((ok) => setTimeout(ok, (W.delay && W.delay[table]) || 0)).then(answer).then(res, rej);
        return (...a) => { call.ops.push([k, ...a]); return chain; };
      } });
      return chain;
    },"""
start = cp.FAKE_SUPABASE.index('    from(table) {')
end = cp.FAKE_SUPABASE.index('    channel()')
cp.FAKE_SUPABASE = cp.FAKE_SUPABASE[:start] + BUILDER.strip('\n') + '\n' + cp.FAKE_SUPABASE[end:]

WS = {
    'projects': [
        {'id': P1, 'title': 'Tide Alarm [[sneaky|restart]] <b>x</b>', 'description': 'Warns downtown when king tides flood {streets}.', 'required_skills': ['React', 'Hardware'], 'status': 'active', 'creator_id': GRACE, 'created_at': '2026-12-01'},
        {'id': P2, 'title': 'Porch Radio', 'description': 'A community radio for porches.', 'required_skills': [], 'status': 'open', 'creator_id': GRACE, 'created_at': '2026-12-05'},
        {'id': P3, 'title': 'My Mural Bot', 'description': 'Paints murals.', 'required_skills': ['Art'], 'status': 'active', 'creator_id': ME, 'created_at': '2026-12-06'},
    ],
    'project_members': [{'project_id': P1, 'user_id': GRACE, 'role': 'creator', 'left_at': None}, {'project_id': P3, 'user_id': ME, 'role': 'creator', 'left_at': None}],
    'opportunities': [{'id': O1, 'title': 'Mentor a student team', 'opportunity_type': 'mentorship', 'summary': 'Two hours a week.', 'skills': ['React'], 'status': 'open', 'is_public': True}],
    'opportunity_interests': [],
    'people': [{'id': GRACE, 'name': 'Grace Hopper', 'skills': 'React, Hardware', 'is_disabled': False},
               {'id': '88888888-8888-4888-8888-888888888888', 'name': 'Linus', 'skills': 'Hardware', 'is_disabled': False},
               {'id': ME, 'name': 'Ada Test', 'skills': 'React', 'is_disabled': False}],
}
MEMBER = {'session': {'user': {'id': '00000000-0000-4000-8000-000000000001'}},
          'tables': {'community': {'id': ME, 'name': 'Ada Test', 'skills': 'React, Design', 'is_disabled': False}, 'published_community_needs': [cp.NEED]},
          'ws': WS}
VISITOR = {'session': None, 'tables': {'published_community_needs': [cp.NEED]}, 'ws': WS}


def go_workshop(page):
    cp.type_cmds(page, ['ada', 'skip', 'n', 'e'])  # name, interests, porch -> lobby -> workshop
    page.wait_for_timeout(200)


def writes(page):
    return page.evaluate('window.__writes || []')


def click(page, label, nth=-1):
    page.locator('#out button.k', has_text=label).nth(nth).click()
    page.wait_for_timeout(300)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    args = ap.parse_args()
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch()

        # Visitor: no members-only data is read; the tube explains sign-in.
        ctx, page, errors, outside = cp.page_for(b, VISITOR)
        go_workshop(page)
        cp.type_cmds(page, ['projects'])
        page.wait_for_timeout(300)
        t = cp.out_text(page)
        check('only opens for signed-in members' in t, 'visitor: PROJECTS explains sign-in')
        tables = set(page.evaluate('window.__tables'))
        check(tables <= {'published_community_needs'}, f'visitor reads no members-only tables: {sorted(tables)}')
        check(not writes(page), 'visitor writes nothing')
        check(not errors and not outside, f'visitor: no errors or outside requests {errors} {outside}')
        ctx.close()

        # Member on desktop
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        go_workshop(page)
        chips = page.inner_text('#chips')
        check(all(c in chips for c in ['PROJECTS', 'OPPORTUNITIES', 'COLLABORATE', 'NEW PROJECT']), f'workshop chips: {chips!r}')
        page.locator('#chips button', has_text='PROJECTS').click(); page.wait_for_timeout(400)
        t = cp.out_text(page)
        check('THE PROJECT BOARD' in t and 'Porch Radio' in t and 'My Mural Bot' in t, 'PROJECTS lists real projects')
        check(t.index('Tide Alarm') < t.index('Porch Radio'), 'your skill match comes first')
        check('[[sneaky|restart]] <b>x</b>' in t, 'project titles are shown as plain text, never markup')
        check(page.locator('#out button[data-c="restart"]').count() == 0 and page.locator('#out b').count() == 0, 'no injected buttons or tags')
        check('by Grace Hopper' in t, 'creator names come from visible profiles')
        check('✓ you bring React' in t, 'skill match shown')
        check('My Mural Bot (yours)' in t and 'by you' in t, 'your own project is marked')
        check(not writes(page), 'browsing writes nothing')

        click(page, 'DETAILS', 0)
        check('{streets}' in cp.out_text(page), 'DETAILS shows the description as text')

        click(page, 'ASK TO JOIN', 0)
        check('Innovation Engine notifies' in cp.out_text(page) and not writes(page), 'ASK TO JOIN asks first and writes nothing yet')
        chips = page.inner_text('#chips')
        check('CONFIRM' in chips and 'CANCEL' in chips, f'confirm chips while a request waits: {chips!r}')
        page.locator('#chips button', has_text='CANCEL').click(); page.wait_for_timeout(200)
        check(not writes(page) and 'Nothing was sent' in cp.out_text(page), 'CANCEL sends nothing')
        cp.type_cmds(page, ['join 1', 'confirm']); page.wait_for_timeout(400)
        w = writes(page)
        check(w == [{'table': 'project_members', 'row': {'project_id': P1, 'user_id': ME, 'role': 'pending'}}], f'CONFIRM sends exactly a pending join request: {w}')

        cp.type_cmds(page, ['collaborate 1']); page.wait_for_timeout(400)
        t = cp.out_text(page); t = t[t.rindex('COLLABORATORS ·'):]
        check('• Linus · Hardware' in t, 'COLLABORATE lists visible members with matching skills')
        check('Grace Hopper' not in t, 'the existing team is not suggested')
        check('Ada Test' not in t, 'you are never suggested to yourself')

        cp.type_cmds(page, ['skills']); page.wait_for_timeout(400)
        check('THE SKILL RACK' in cp.out_text(page), 'SKILLS shows demand')
        cp.type_cmds(page, ['opportunities']); page.wait_for_timeout(400)
        t = cp.out_text(page)
        check('Mentor a student team' in t and "I'M INTERESTED" in t, 'OPPORTUNITIES lists open opportunities')
        cp.type_cmds(page, ['interested 1', 'yes']); page.wait_for_timeout(400)
        check({'table': 'opportunity_interests', 'row': {'opportunity_id': O1, 'community_id': ME}} in writes(page), 'interest after CONFIRM')

        # Spark idea -> idea card -> make it real
        cp.type_cmds(page, ['pull lever']); page.wait_for_timeout(1300)
        cp.type_cmds(page, ['new project']); page.wait_for_timeout(200)
        t = cp.out_text(page)
        check('IDEA CARD' in t, 'NEW PROJECT opens an idea card')
        chips = page.inner_text('#chips')
        check('DESCRIBE…' in chips and 'MAKE IT REAL' in chips, f'idea card chips: {chips!r}')
        page.locator('#chips button', has_text='DESCRIBE…').click()
        check(page.input_value('#cmd') == 'describe ', 'DESCRIBE… chip fills the command line')
        cp.type_cmds(page, ['title Tide Alarm 2', 'create project'])
        check('needs a description' in cp.out_text(page) and len(writes(page)) == 2, 'no description, no project')
        cp.type_cmds(page, ['describe An alarm that texts when king tides flood downtown.', 'skills needed React, LoRa'])
        if shots:
            page.screenshot(path=str(shots / 'workshop-desktop.png'))
        cp.type_cmds(page, ['create project']); page.wait_for_timeout(200)
        check(len(writes(page)) == 2 and 'with you as its creator' in cp.out_text(page), 'CREATE asks first')
        cp.type_cmds(page, ['confirm']); page.wait_for_timeout(400)
        w = writes(page)[-1]
        check(w == {'table': 'projects', 'row': {'title': 'Tide Alarm 2', 'description': 'An alarm that texts when king tides flood downtown.', 'required_skills': ['React', 'LoRa'], 'status': 'active', 'creator_id': ME}}, f'project created with IE fields: {w}')
        check("IT'S REAL" in cp.out_text(page), 'creation celebrated')
        check(len([x for x in writes(page) if x['table'] == 'project_members']) == 1, 'creator membership left to the database')

        # Signing out clears members-only lists and the pending/draft state
        cp.type_cmds(page, ['new project Leftover', 'describe Something long enough here.', 'create project'])
        page.evaluate('window.__authFire(null)'); page.wait_for_timeout(500)
        check(page.locator('#out .ws').count() == 0, 'signing out clears Workshop lists from the window')
        cp.type_cmds(page, ['confirm']); page.wait_for_timeout(300)
        check(len(writes(page)) == 3 and not any(x['row'].get('title') == 'Leftover' for x in writes(page)), 'a pending create does not survive sign-out')
        check(not errors and not outside, f'member: no errors or outside requests {errors} {outside}')
        ctx.close()

        # Refusal from Innovation Engine is reported
        refuse = json.loads(json.dumps(MEMBER)); refuse['ws']['refuse'] = {'project_members': {'code': '42501', 'message': 'You can ask to join a project; the project creator decides who joins the team'}}
        ctx, page, errors, _ = cp.page_for(b, refuse)
        go_workshop(page)
        cp.type_cmds(page, ['projects']); page.wait_for_timeout(400)
        cp.type_cmds(page, ['join 1', 'confirm']); page.wait_for_timeout(400)
        check('Innovation Engine said no: You can ask to join' in cp.out_text(page), 'server refusal shown in plain words')
        ctx.close()

        # Stale buttons, server changes between ask and confirm, a delayed account switch, pitch feedback
        ctx, page, errors, outside = cp.page_for(b, MEMBER)
        go_workshop(page)
        cp.type_cmds(page, ['projects']); page.wait_for_timeout(400)
        old_join = page.locator('#out button.k[data-c^="join "]').first
        check(old_join.get_attribute('data-c') == 'join ' + P1, f'buttons carry the project id: {old_join.get_attribute("data-c")}')
        # The board changes (Tide Alarm closes; a new project takes #1) and is listed again.
        page.evaluate(f"window.__fake.ws.projects = window.__fake.ws.projects.filter((p) => p.id !== '{P1}').concat([{{ id: '{P1.replace('2', 'a')}', title: 'Newcomer', description: 'New.', required_skills: ['React'], status: 'active', creator_id: '{GRACE}', created_at: '2026-12-14' }}])")
        cp.type_cmds(page, ['projects']); page.wait_for_timeout(400)
        old_join.click(); page.wait_for_timeout(400)
        t = cp.out_text(page)
        check("isn't on the board any more" in t and not writes(page), 'an old ASK TO JOIN button never hits the new #1')
        # Ask, then the project closes before CONFIRM: re-checked, nothing sent.
        cp.type_cmds(page, ['join 1']); page.wait_for_timeout(400)
        page.evaluate("window.__fake.ws.projects = window.__fake.ws.projects.filter((p) => p.title !== 'Newcomer')")
        cp.type_cmds(page, ['confirm']); page.wait_for_timeout(500)
        t = cp.out_text(page); check("isn't open on the board any more, so nothing was sent" in t and not writes(page), 'CONFIRM re-checks Innovation Engine first' + ('' if "isn't open on the board any more" in t else ': ' + t[-500:]))
        # Editing the card withdraws a waiting MAKE IT REAL.
        cp.type_cmds(page, ['new project Card', 'describe A card long enough to create.', 'create project']); page.wait_for_timeout(300)
        cp.type_cmds(page, ['describe A different description now.']); page.wait_for_timeout(100)
        check('was withdrawn' in cp.out_text(page), 'editing the card withdraws the waiting confirmation')
        cp.type_cmds(page, ['confirm']); page.wait_for_timeout(300)
        check(not writes(page), 'nothing created from the withdrawn confirmation')
        cp.type_cmds(page, ['discard draft'])
        # Delayed account switch: the old account's board never lands in the new account's window.
        page.evaluate("window.__fake.ws.delay = { projects: 700 }; window.__fake.profiles = { '00000000-0000-4000-8000-000000000009': { id: '99999999-9999-4999-8999-999999999999', name: 'Ben Test', skills: '', is_disabled: false } }")
        cp.type_cmds(page, ['projects']); page.wait_for_timeout(100)
        page.evaluate("window.__fake.tables.community = null; window.__authFire({ user: { id: '00000000-0000-4000-8000-000000000009' } })")
        page.wait_for_timeout(1300)
        check(page.locator('#out .ws').count() == 0, f'a board requested before the switch never appears after it ({page.locator("#out .ws").count()} lines)')
        check(not writes(page), 'nothing written across the switch')
        check(not errors and not outside, f'stale/switch: no errors {errors} {outside}')
        ctx.close()

        # Pitch: success only after the server accepts; a refusal says it didn't go out.
        talk = json.loads(json.dumps(MEMBER)); talk['presence'] = {'social': True, 'rooms': {'workshop': ['Descartes']}}
        ctx, page, errors, outside = cp.page_for(b, talk)
        go_workshop(page)
        page.click('#presenceBtn'); page.wait_for_timeout(900)
        cp.type_cmds(page, ['collaborate']); page.wait_for_timeout(500)
        say_btn = page.locator('#out button.k[data-fill="say "]')
        check(say_btn.count() >= 1, 'with no idea card, the room button is SAY…, not PITCH')
        say_btn.last.click(); check(page.input_value('#cmd') == 'say ', 'SAY… fills the command line')
        page.fill('#cmd', '')
        cp.type_cmds(page, ['new project Tide Talk', 'describe A pitch long enough to share.'])
        page.evaluate("window.__socialCall = () => ({ data: { ok: false, reason: 'slow_down' }, error: null })")
        cp.type_cmds(page, ['share idea']); page.wait_for_timeout(500)
        t = cp.out_text(page)
        check("The pitch didn't go out" in t and 'Pitched to the room' not in t, 'a refused pitch is not claimed as delivered')
        page.evaluate("window.__socialCall = (fn, args) => { window.__pitched = args; return { data: { ok: true, id: 1 }, error: null }; }")
        cp.type_cmds(page, ['share idea']); page.wait_for_timeout(500)
        check('Pitched to the room' in cp.out_text(page) and 'Tide Talk' in (page.evaluate('window.__pitched') or {}).get('p_text', ''), 'an accepted pitch is confirmed')
        check(not errors and not outside, f'pitch: no errors {errors} {outside}')
        ctx.close()

        # Phone
        ctx, page, errors, outside = cp.page_for(b, MEMBER, mobile=True)
        go_workshop(page)
        page.locator('#chips button', has_text='PROJECTS').click(); page.wait_for_timeout(400)
        sizes = page.eval_on_selector_all('#out .ws button.k', 'els => els.map(e => e.getBoundingClientRect().height)')
        check(sizes and min(sizes) >= 24, f'buttons tall enough to tap: {sorted(sizes)[:3]}')
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        check(not overflow, 'no sideways scrolling on a phone')
        if shots:
            page.screenshot(path=str(shots / 'workshop-phone.png'))
        check(not errors and not outside, f'phone: no errors {errors} {outside}')
        ctx.close()
        b.close()
    print(f"\n{'ALL PASS' if not cp.FAILS else str(len(cp.FAILS)) + ' FAILED'}")
    sys.exit(1 if cp.FAILS else 0)


if __name__ == '__main__':
    main()
