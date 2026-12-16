# Clubhouse evolution operator guide

**Off by default.** This is a deterministic fixed-recipe automation
framework. It has no unattended general-purpose AI development agent.
Only prewritten edits are possible. Source and review logic require human
maintenance. The draft, release and rollback jobs are hard-disabled even if
someone sets the release variable.

The main branch ruleset for independent development requires a PR,
resolved conversations and Site PR checks. It blocks deletion and force
pushes. Zero required approvals means CODEOWNERS is advisory. This
configuration permits read-only auditing and does not satisfy the stricter
publication preflight. Keep all three modification jobs locked.

The audit and controls landed through #598 and #599. The underscore
folder is excluded by default Jekyll rules.

## Clubhouse audit notifications

[View workflow runs](https://github.com/Charlestonhacks/charlestonhacks.github.io/actions/workflows/clubhouse-evolution.yml) · [Maintenance warning](https://github.com/Charlestonhacks/charlestonhacks.github.io/issues/602)

GitHub schedules the audit daily at **09:23 UTC**. Successful Monday runs post a summary on [issue #601](https://github.com/Charlestonhacks/charlestonhacks.github.io/issues/601) after weekly checks. Other successful days are quiet. Failures trigger a report attempt when the reporting job can run. Manual runs follow the same UTC calendar. A delayed, cancelled or missing run may produce no comment.

The audit reads the site. Only the reporting job has issue write permission. Draft creation, publishing and rollback are locked. Keep member information and credentials out of this public issue.

### Verification record

- [First manual main audit](https://github.com/Charlestonhacks/charlestonhacks.github.io/actions/runs/49702988888) passed on 72b3fe4. Its report job correctly skipped a non-Monday success.
- [Isolated delivery check](https://github.com/Charlestonhacks/charlestonhacks.github.io/actions/runs/49704310779) confirmed `CLUBHOUSE_MODE=audit`, `CLUBHOUSE_REPORTS=on` and `CLUBHOUSE_REPORT_ISSUE=601`. The bot [posted this test](https://github.com/Charlestonhacks/charlestonhacks.github.io/issues/601#issuecomment-7757326049) at 02:46:01 UTC on 16 December 2026 without an @mention. The test exercised the reporting command separately from the production trigger.
- At setup, the first scheduled run and actual device receipt remained unobserved.

### If an alert is missing

1. Open the workflow and check for a run with event **schedule** on main. Open the run and inspect **audit**, **validate** and **report**. A successful manual run alone cannot confirm scheduling.
2. If a report was due, check the three repository variables, the issue number, whether comments are locked and the report job log. A failure of the reporting job itself needs separate GitHub Actions notifications.
3. If the comment exists, check your GitHub inbox, issue subscription, GitHub Mobile notification preferences, OS permissions and quiet hours. Subscription does not guarantee a push for ordinary comments. Compare the test timestamp with the device alert.
4. To mute issue reports only, set `CLUBHOUSE_REPORTS=off`. To pause the entire cycle, disable **Clubhouse evolution** in Actions and cancel any pending runs. Re-enable with audit mode only. Investigate two consecutive failures before resetting suspension.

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

## Evaluating an improvement

Apply the [charter](CHARTER.md) before using the recipe scores below.
A score helps order technical findings. It cannot establish a human
need, confer consent or authorize a change. The following decisions
belong to human reviewers.

1. **Establish the need.** Identify the shared experience someone wants
   to create or the barrier they face. Separate what happened from what
   people requested and what remains conjecture. A reproducible access
   barrier can warrant priority even if only one person reports it.
   Silence tells us nothing about consent or satisfaction.
2. **Invite participation.** Offer an optional way to shape the idea
   through existing feedback or contribution channels. Invite alternatives
   from people affected, including those who might lose something.
   Preserve disagreement. Check permission before reusing a contribution
   and respect the contributor's choice about credit.
3. **Protect choice.** Reject proposals that depend on coercion,
   intrusive observation or loss of privacy. Never add tracking, profile
   members or mine conversations for direction. Use reproducible tests
   and feedback freely offered for this purpose. Keep private material,
   identities and raw messages out of public records and AI prompts.
4. **Compare outcomes.** Consider keeping the experience unchanged,
   simplifying it, removing a burden and adding something. Prefer the
   least disruptive option that meets the need. Weigh the strength of
   the evidence, accessibility, benefit, possible harm, cost and ease of
   reversal. Activity, retention and feature counts cannot establish
   success. Defer speculative changes until there is a human reason to act.
5. **Make a human decision.** Record the choice and rationale using the
   [review record](REVIEW.md). Refer questions of purpose or values to
   the community and human owner. Preserve all existing approval, scope,
   testing and rollback requirements. A decision to remove something
   grants no automatic permission to delete code, content or data.

During weekly triage, apply these criteria to recommendations before
taking any forward. During monthly review, revisit decisions against
voluntary feedback and reported harms. At quarterly charter review, ask
whose experience is missing and whether the goals still serve people.
Record a reason and a trigger for reconsideration when taking no action.
No new report, survey or code change is required for its own sake.

**Example.** A keyboard test shows that focus skips a story prompt.
That is a reproducible observation. Whether people want more prompts
is unknown. An AI suggestion to add reminders supplies no evidence of
demand. Compare restoring keyboard access with leaving the barrier in
place. Verify that a person can reach and dismiss the prompt without a
mouse. Opening more prompts would not demonstrate that result.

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

1. Verify the main ruleset above. For any future automated changes,
   require independent review, stale approval dismissal, last-push
   approval and code-owner enforcement before unlocking the jobs.
   Review bypass lists separately and arrange an independent code owner
   if the sole owner authors protected changes.
2. In Settings → Secrets and variables → Actions → Variables set
   CLUBHOUSE_MODE to audit for read-only runs. From Actions → Clubhouse
   evolution run on main without an undo input. Confirm the live HTML
   matches Pages. Look at Summary and job logs. Keep reports off for
   strictly read-only operation.
3. To receive reports, use the settings in the verification record.
   Subscribe to #601 and enable GitHub Actions failure notifications.
   Reporting is the only enabled workflow function that writes to GitHub.
4. Draft creation is locked. A separate reviewed change would have to
   enable draft mode and remove the draft interlock. Do not grant PR
   creation privileges for the audit stage.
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
