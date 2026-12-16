# Clubhouse evolution operator guide

**Off by default.** Review both stacked PRs together. The first supplies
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
   unprotected. Write jobs also require the API protected flag, which
   cannot prove the specific rules. Verify them separately.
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
5. **Separate production approval required.** Before any release mode,
   protect the clubhouse-production environment for main only. Use a
   dedicated expiring repository-only contents writer as environment
   secret CLUBHOUSE_PAGES_TOKEN, never a repository secret. Pages branch
   builds need a non-GITHUB_TOKEN push. Give only that identity the
   required main publication exception. Keep independent rules restricting
   changes to control paths, tests and workflows without that exception.
   If these controls or cost limits are unavailable, stay in audit or
   draft. Test the identity, restrictions, Pages response and rollback in
   a disposable repository before setting release. This credential can
   write more than one path at GitHub level. The exact diff gate protects
   normal operation, not theft of that credential. No token was installed.

## Stop, recover and reverse

Disable the workflow in Actions and cancel queued or running jobs to
stop immediately. Check main first if publication has begun. Cancellation
can interrupt rollback. Clear the mode for a persistent pause. To resume,
enable the workflow and restore the desired mode. Two consecutive
unsuccessful completed main runs suspend new cycles using Actions history.
After diagnosis set CLUBHOUSE_RESET to the latest completed run **number**
and rerun. Retain run history. Deleting runs can erase this memory.

In release mode select Run workflow on main and paste the current
40-character evolution commit SHA into undo. Only that exact single-parent
approved change is reversible automatically. The inverse is a new commit.
For an older release or intervening work, pause and open a reviewed
single-commit revert PR from current main. Resolve conflicts with the
maintainer. Never reset main. Compare the resulting document and rerun
the read-only release smoke workflow at the correct existing stage.

The release job verifies the previous live document before pushing,
then allows 16 HTTPS probes 45 seconds apart for Pages propagation.
Persistent mismatch attempts the inverse only at the expected tip and
verifies it again. Any failed deployment stays red even after recovery.
If rollback fails, pause, inspect build logs and confirm the live version
before further changes. This detects document drift and outages, not
all runtime regressions. Browser validation runs locally before publication.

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
