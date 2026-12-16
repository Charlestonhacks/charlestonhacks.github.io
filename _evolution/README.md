# Clubhouse evolution operator guide

**Off by default.** This is a deterministic fixed-recipe automation
framework. It has no unattended general-purpose AI development agent.
Only prewritten edits are possible. Source and review logic require human
maintenance. The release and rollback jobs are hard-disabled even if
someone sets the release variable.

Keep #599 based on codex/clubhouse-evolution until #598 is merged.
Verify its merged state, then check or change #599's base to main,
resolve any conflicts and require fresh Site PR checks on the final SHA.
The temporary stacked review workflow runs only on PR #599 against
the foundation. Its read-only head job tests the exact head against
the PR base. Its audit job independently requires latest built Pages SHA
equal to main and HTTPS byte equality with that main snapshot. The head job also forbids Clubhouse drift relative to the stacked base.
Either job failing blocks acceptance. This exercises the audit script,
not production scheduling, issue delivery or publisher permissions.

Review both stacked PRs together. The first supplies
the charter and audit. The second replaces its schedule with the complete
controller. Neither changes the served Clubhouse. The underscore folder is
excluded by default Jekyll rules. There is no server or new data store.

## Evidence and design

The site serves Pages from main at the repository root. Its Clubhouse
uses one query version across modules, browser-local guest and member
slots, and separate opt-in social features. Innovation Engine maintains
the Supabase integration suites for presence, workshop, coop, guestbook,
social and yarn wall. Nearify web handles events and the private iOS
project has its own development instructions. All three stay read-only.
No privileged smoke test, production member session, analytics event,
migration, discussion room or multiplayer switch is needed.

GitHub Actions runs one serialized daily cycle at 09:23 UTC, subject to
GitHub delays. Only main is eligible. No push or PR trigger. Daily checks
compare the HTTPS document with Git and inspect CSP, active content,
skip navigation, labeling and live announcements. Monday adds source size,
ranked usability findings and the complete local gate. On the first of
each month the audit retrieves MDN compatibility releases and Crossref
DOIs and checks voluntary choices. January, April, July and October add
a charter review for status pressure and exclusion. Missed calendar dates
need a manual rerun on that date. Check the Actions schedule after long
periods of repository inactivity.

Research is a reading list. A DOI is not evidence of benefit. The feeds
can fail separately and never provide code, shell arguments, instructions
or authority. The system does not interpret studies or infer psychological
outcomes. Review the linked work for relevance, sample bias, accessibility
and adverse effects before proposing any new recipe. For example, a
voluntary invitation to an offline event might widen participation while
excluding people unable to travel. Consider an equivalent remote option.
No participant data is collected to test this.

## Authority and review

The only positive-scoring recipes give the sound toggle a stable name
and make the suggested commands a named group. An optional hint scores
zero and stays out. Scores are editorial estimates of evidence times
benefit less effort and risk, not measured outcomes. At most one edit
per run. A reverted recipe is excluded by main history. An open automation
draft or matching prior draft among the 100 most recent PRs suppresses
another proposal. No work is a valid result.

The generator has no write token. A separate job reconstructs the change
from the same SHA. An independent static specification compares all bytes,
file mode and status and binds the result to the tested Git blob. A fresh
publisher repeats that check and verifies the one-file commit. No branch
or artifact supplied by a contributor is executed by the publisher.
Only the HTML shell changes, so the JS and CSS version graph stays intact.
The existing version and mixed-cache suites still run. A stale main blocks
publication. No force push. No generated change can touch the charter,
tests, scripts, permissions, workflows, database, policies or integrations.

Bug, accessibility, performance, mobile, maintenance and fictional
improvements qualify for consideration only through human-reviewed
exact recipes. Everything else stays advisory. For expanded scope open
a separate human PR with charter rationale, regression, cost, expected
benefit and inverse. Obtain owner approval before extending either spec.
No general code-writing agent or semantic AI reviewer runs here.

## Owner setup, in order

1. Leave CLUBHOUSE_MODE unset while reviewing. Merge only when authorized.
   Configure a main ruleset requiring code owner review and blocking
   force pushes and deletion. Confirm @deckerd451 is the intended owner.
   CODEOWNERS alone cannot enforce review. At inspection main was
   unprotected. Install active rules for main with at least one independent
   approval, mandatory code-owner review, stale approvals dismissed,
   approval of the most recent push by another reviewer, no force pushes
   and no deletion. Require Site PR checks from GitHub Actions. Confirm
   ownership on the base branch and test an unauthorized control edit
   in a disposable repository. The listed owner must have write access.
   An author cannot approve their own PR. Arrange a second authorized
   owner and update the checker by review if necessary. Inspect bypass
   lists including administrators and apps separately. The preflight
   checks effective branch rules and the exact CODEOWNERS file and API
   errors. Missing or unreadable evidence denies publication. It cannot
   prove every actor restriction. No settings are installed by this PR.
2. In Settings → Secrets and variables → Actions → Variables set
   CLUBHOUSE_MODE to audit for read-only runs. From Actions → Clubhouse
   evolution run on main without an undo input. Confirm the live HTML
   matches Pages. Look at Summary and job logs. Keep reports off for
   strictly read-only operation.
3. For phone delivery subscribe in GitHub Mobile to one dedicated public
   issue, set CLUBHOUSE_REPORT_ISSUE to its number and CLUBHOUSE_REPORTS
   to on. Enable failed workflow notifications too. Weekly comments,
   failures, releases and reversals link to the run. No private details
   belong there. Delivery depends on GitHub notification settings.
4. For draft only, allow Actions to create PRs, ensure its token cannot
   bypass main protection and set mode to draft. A token-created PR
   may not launch downstream checks. Validation already ran before push.
   If PR creation fails, inspect the existing evolution branch before
   retrying. Do not approve bot PRs automatically.
5. **Production is locked. Do not provision a credential.** A future
   separately reviewed PR would have to remove both literal false guards
   and add release to the allowed modes. Before that, require a main-only
   protected environment, independent approval without self-review or
   admin bypass, and a dedicated short-lived one-repository GitHub App
   installation token restricted to contents write, Pages read and
   metadata read. No PAT, workflow write, administration, secrets,
   deployments or organization permissions. Never give the draft bot
   bypass. Do not give a publisher blanket bypass. Direct pushes would
   require a narrowly isolated PR exception and separate non-bypassable
   protection for controls, tests and everything outside the HTML target.
   A contents token is not path-scoped. If the host cannot enforce this,
   keep direct publication locked and use reviewed PRs. Validate token
   scope, expiration, Pages build identity and revocation in a disposable
   repository first. The dormant secret name is only a placeholder.

## Stop, recover and reverse

Disable the workflow in Actions and cancel queued or running jobs to
stop immediately. Check main first if publication has begun. Cancellation
can interrupt rollback. Clear the mode for a persistent pause. To resume,
enable the workflow and restore the desired mode. Two consecutive
unsuccessful completed main runs suspend new cycles using Actions history.
After diagnosis set CLUBHOUSE_RESET to the latest completed run **number**
and rerun. Retain run history. Deleting runs can erase this memory.

### Identifying a release and recovering

The following describes the locked publisher and disposable drills.
There is no live undo button in this revision. Record the full release
SHA, parent, run link and Pages build before declaring a release healthy.
After subsequent merges locate candidates from main with

    git fetch origin main
    git log origin/main --first-parent --format='%H %P %s' --grep='^Clubhouse evolve '
    git show --stat FULL_SHA
    git diff FULL_SHA^ FULL_SHA -- clubhouse/index.html

Match the SHA against the publisher log and Pages build history. A
subject alone does not prove provenance. A squash or merge of a draft
is ordinary human work and needs review. Never feed an arbitrary SHA
to an automatic revert. After intervening work the tool refuses undo.
Branch from current main, inspect the original patch and propose a
reviewed inverse preserving later changes. Run the full gate and verify
Pages after any approved recovery.

The dormant undo input accepts only the exact current 40-character SHA
with one parent, expected subject, file, mode and approved byte delta.
A new inverse commit must reproduce the entire parent tree. Remote main
is checked before and after push. No force push. Initial Pages mismatch
prevents release. After push, up to 16 probes 45 seconds apart require
both the exact latest built SHA and matching live HTML. A failed build,
stale cache, permissions failure or outage cannot count as success.
Persistent failure attempts one inverse only at the original tip.
The inverse must itself build and serve correctly. If that cannot be
verified, treat recovery as unknown even when Git has been restored.
Pause immediately, inspect main, Pages builds, logs and live content,
and escalate to a maintainer. Cancellation, timeout, concurrent commits
or rejected pushes can leave manual recovery necessary. Even verified
automatic recovery leaves a failed run. No claim of arbitrary reversibility.

GitHub Mobile delivery remains unverified. A future opt-in drill should
compare a test issue comment URL and timestamp with the subscribed
owner's actual device alert. A successful API response alone is insufficient.

## Reproduce and cost

Use Node 24, Python 3.12, Git and Playwright with Chromium as installed
in the workflow. From the repository root run the following.

    python3 -B _evolution/demo.py
    bash _evolution/gate.sh
    python3 -B _evolution/audit.py

The demo uses temporary real Git remotes, a simulated Pages reader and
a captured PR request. It tests no-op, unauthorized edits, stale or bad
input, drift, draft, success, owner undo, failed monitoring, quarantine
and suspension. The gate runs homepage and Clubhouse tests including coop,
Python checkers, media and asset regression, Chromium mixed-cache and
offline mobile and desktop keyboard and save checks. The last command
requires live HTTPS access. No external write is needed for these commands.

Native task lookup succeeded and returned nine automations. That does
not establish available slots, agent credits, background repository
credentials or guaranteed runtime. No task or paid API was provisioned.
Actions exposes successful existing runs and public standard Linux runners
normally have no per-minute charge under GitHub's public-repository terms.
Check https://docs.github.com/billing and organization spending policies
before enabling. Billing and default workflow permission endpoints returned
403 here. No account-specific quota or charge guarantee was available.
The job caps are 4 minutes for audit, 15 validation, 4 review, 4 draft,
34 release, 18 manual undo and 2 reporting. At 31 daily audits and five
weekly gates that is at most 199 runner minutes before reports, manual
runs and retries in audit mode. No artifact storage, AI API, new hosting
or database budget is requested. Keep paid runners disabled.
