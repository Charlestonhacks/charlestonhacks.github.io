"""Synthetic race tests. Run with IE_DIR pointing to the Innovation Engine checkout."""
from clubhouse_workspace_revocation import (BASE, IE, IE_DIR, IE_FAKE, BEN, ADA, sess,
                                           serve, sync_playwright, json, check, FAILS)

# Hold setSession open across the manual startup check and inject stale events.
fake = IE_FAKE.replace('const email =', '''
  if (t.access_token.startsWith('slow')) {
    await new Promise(resolve => window.release = resolve);
    t.access_token = t.access_token.slice(4);
  }
  if (t.access_token === 'fail') return {error:new Error('rejected')};
  const email =''') + '\nwindow.stale = () => fire("SIGNED_IN", read());'
parent = """
<script>
addEventListener('message', e => {
  if (!e.data.nonce) return;
  window.send = token => e.source.postMessage({...e.data,
    type: token ? 'SESSION' : 'AUTH_REQUIRED',
    tokens:{access_token:token,refresh_token:'test'}}, e.origin);
});
</script>
<iframe src="%s"></iframe>""" % IE


def route(r):
    url = r.request.url
    if url.startswith(BASE):
        return r.fulfill(content_type='text/html', body=parent)
    if url.startswith('https://esm.sh/@supabase/supabase-js'):
        return r.fulfill(content_type='application/javascript', body=fake)
    if url.startswith(IE):
        return serve(r, IE.rstrip('/'), IE_DIR)
    return r.abort()


with sync_playwright() as p:
    browser = p.chromium.launch()
    for case in ('delayed', 'failed', 'overlap', 'revoked', 'standalone'):
        page = browser.new_page(service_workers='block')
        page.route('**/*', route)
        page.add_init_script("localStorage.DEBUG='1';localStorage.ie_fake_session=" +
                             json.dumps(json.dumps(sess(BEN))))
        logs = []
        page.on('console', lambda m: logs.append(m.text))
        page.add_init_script("""window.started = [];
            addEventListener('authenticated-user', e => started.push(e.detail.user.email));""")
        page.goto(IE if case == 'standalone' else BASE)
        if case == 'standalone':
            page.wait_for_timeout(700)
            check(page.evaluate('started') == [BEN['email']], case)
            page.close()
            continue
        frame = page.frames[-1]
        page.wait_for_function('!!window.send')
        page.evaluate("send('slowtok:ada@example.test')")
        frame.wait_for_function('!!window.release')
        page.wait_for_timeout(350)
        frame.evaluate('stale()')
        page.wait_for_timeout(150)
        starts = lambda: [l.split()[-1] for l in logs if 'bootstrap starting for:' in l or 'Already logged in as:' in l]
        check(not starts(), case + ' pending ' + str(starts()))
        if case != 'delayed':
            page.evaluate('token => send(token)', dict(failed='fail', overlap='tok:lee@example.test', revoked=None)[case])
            page.wait_for_timeout(100)
        frame.evaluate('release()')
        page.wait_for_timeout(450)
        if case in ('revoked', 'failed'):
            frame.evaluate("localStorage.ie_fake_session=" + json.dumps(json.dumps(sess(BEN))) + "; stale()")
            page.wait_for_timeout(150)
        expected = dict(delayed=[ADA['email']], overlap=['lee@example.test']).get(case, [])
        check(starts() == expected and frame.evaluate('started') == expected, case + ' final ' + str(starts()))
        page.close()
    browser.close()
raise SystemExit(bool(FAILS))
