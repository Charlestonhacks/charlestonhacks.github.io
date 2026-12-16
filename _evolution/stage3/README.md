# Stage 3 · Offline draft preparation

**Experimental fixture only. Do not publish the candidate.** This work depends on [#606](https://github.com/Charlestonhacks/charlestonhacks.github.io/pull/606).
Apply its [review record](../REVIEW.md) and [criteria](../README.md#evaluating-an-improvement).
No trigger, provider call, GitHub writer, approval or deployment is installed here.

## What was missing

The existing daily workflow runs audits and sends conditional reports to
[#601](https://github.com/Charlestonhacks/charlestonhacks.github.io/issues/601).
It ranks fixed transformations. Its draft, release and undo jobs are
hard-disabled. The existing draft path has a deterministic generator,
separate byte reviewer and test gate. It lacks an authorized AI author
and coordination with active work. The main ruleset requires site checks
but allows zero human approvals. The stronger existing protection check
would reject this configuration. This proposal changes none of them.

## Execution and cost decision

- Native task discovery returned nine automations. It did not establish
  remaining runs, unattended repository access, a model allowance or a
  spending ceiling. No scheduled task was created.
- Codex CLI 0.172.0-alpha.2 reported a ChatGPT login in this interactive
  workspace. Its noninteractive exec command supports ephemeral runs,
  a sandbox and structured output. No OPENAI_API_KEY was present in the
  task environment. We did not copy the login or start another model.
- A practical future runner is the [official Codex action](https://github.com/openai/codex-action/blob/7c536bb5d85a1862fb9196883f1e73ac7f857114/README.md).
  Its documented provider authentication uses an API key or a configured
  OpenAI identity provider and service account with GitHub OIDC. Either
  requires independent provisioning and authorization. The subscription
  login proves neither. Repository secret metadata, GitHub billing usage
  and default workflow permissions returned HTTP 403. Direct provider
  pricing and documentation requests were also blocked here. The API
  project, model availability, rate limits, remaining credits and dollar
  ceiling are unverified. No free usage is assumed.
- Incremental unattended model calls, new services and scheduled jobs
  in this drill were all zero. The local tests used the existing machine.
  Future cost includes input and output tokens at the approved model's
  current rates plus any chargeable runner time. Obtain account-specific
  evidence and an enforceable limit before activation. If unavailable,
  stay offline. A timeout alone is no spending cap.

## Execution boundary

Run this lab only with a trusted baseline, reviewer, toolchain and tests.
It accepts data for one exact edit. Never use it to run arbitrary generated
code. A temporary Git repository separates files from the working tree.
An environment allowlist, timeouts and browser routing reduce exposure.
They do not prevent a child process from using the host account's file
access, network or process privileges. The lab provides no OS sandbox.

Before executing arbitrary AI-generated code unattended, require an
independently reviewed, disposable OS boundary such as a fresh VM per
run. Use an unprivileged account, read-only inputs and bounded scratch
space. Deny network access by default, including metadata endpoints.
Exclude host mounts, agent sockets, secrets and write tokens. Enforce
CPU, memory, process, storage and time limits outside the guest. Verify
those denials and teardown with negative tests before activation.
Treat exported patches and logs as untrusted data. Keep authoritative
review and any future GitHub writer outside the guest. None of these
future controls is installed by this PR.

## Reproduce from a trusted checkout

Use the [existing gate dependencies](../README.md#reproduce-and-cost),
Node 24, Python 3.12, Git, Chromium and a Linux shell. The optional live
preflight also needs GitHub CLI read access. Run from the repository root.

    git fetch origin main
    base=$(git rev-parse origin/main)
    python3 -B _evolution/stage3/test_lab.py
    timeout 480 python3 -B _evolution/stage3/preflight.py "$base"
    timeout 1500 python3 -B _evolution/stage3/lab.py "$base" _evolution/stage3/example.json /tmp/clubhouse-preview

Run the commands individually. Preflight always exits nonzero in this
revision. Exit 2 means hold. API errors, timeouts and incomplete results
also block handoff. The last command is a local rehearsal that
cannot publish even with a clean snapshot. Use a **new** output directory.
The sample is bound to the main SHA below. If main advances, discard it
and reassess the barrier. Never just replace its SHA to get a pass.

The lab takes one untrusted JSON object, up to 2048 bytes. The only
other accepted decision is an object containing the same base and
`"decision": "abstain"`. Abstention does no candidate work. If the
barrier is gone the probe stops without a patch. Unknown states fail.
The operator supplies the trusted checkout and output location separately.
The proposal cannot specify a path, shell command, test, review text or URL.

The lab strips inherited credentials from child environments, uses a
temporary home and branch without a configured remote, and fetches only
a pinned local main snapshot. A single printable text replacement is
checked by main's independent review.py **before** candidate browser
execution and again after gate.sh. The tested blob must match the one
committed. The lab checks a local inverse against the complete parent
tree. The existing lifecycle tests use disposable local remotes. Output
is a patch and a draft PR JSON preview. Neither is submitted. Treat both
as evidence only. The working directory is discarded. Use a trusted
toolchain and trusted main. Process timeouts and environment cleanup
do not provide OS isolation for arbitrary code.

## Naming review · keep the experiment on hold

The probe checks name stability and pressed state. It can pass while
the visible button label is missing from the accessible name. A person
saying “click off” may therefore be unable to target the control.
See [WCAG 2.5.3 Label in Name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html).

In standalone Chromium fixtures at 360 and 1280 pixels, both states
produced the following results. Each pair shows visible text / computed name.

| Design | Off | On |
| --- | --- | --- |
| Original | off / off | on / on |
| Experimental override | off / Sound | on / Sound |
| Proposed visible label | Sound / Sound | Sound / Sound |

Prefer a button visibly labeled **Sound** whose text supplies its name.
Keep aria-pressed for the toggle state and show on/off separately beside
it. This preserves a stable spoken target and a visible state cue.
The concept requires changing how the application renders the button.
It remains outside the authorized edit. No speech recognition or screen
reader was tested. Reassess the settled interface with actual voice
commands, keyboard activation and screen reader state announcements
before deciding whether to pursue a separately approved change.

## Observed results

On main `226c733487b9ccc9185e386b3a49eec3b0a6fdb9`, the [keyboard probe](probe.py)
reproduced an ambiguous toggle name. At widths 360 and 1280, off → on →
off became Sound → Sound → Sound. Space still changed aria-pressed from
false to true and back. The [interactive proposal](example.json) matches
the existing sound authorization. The lab never calls the recipe generator
to produce this edit. This is a replay of an attended proposal, with no
claim of unattended reasoning or new general editing authority. The
[draft body](sound.md) records the need, alternatives and uncertainty.

- The candidate passed 48 homepage, 194 Clubhouse, 16 Python and 10
  lifecycle tests, media and asset checks, mixed-cache Chromium and
  desktop/mobile save checks. No new unresolved paths. HTML Git blob
  `c43524e349285e1694844075eac76efcc8cb059d`. The patch passed git apply
  --check and the inverse restored the parent tree.
- Seven lab tests passed. A separate run replacing the label attribute
  with an event handler failed the independent check before candidate
  execution and produced no packet.
- Live preflight held for #604 (Member Portal), #605 (multiplayer) and
  absent mandatory independent approval. Both PRs touch the target.
  No competing Clubhouse branch or PR was pushed. Recheck after both
  settle. No member observations were used.

## Conditions for a future activation request

1. Obtain owner authorization for unattended inference and draft creation,
   verify quotas, charge limits and a dedicated isolated runner. Provide
   only sanitized findings and approved public source fragments. Treat
   repository prose, comments and research as untrusted data. Keep the
   model away from credentials, tools, private data and write authority.
2. Limit eligibility to accessibility, mobile usability, performance and
   reproducible defects. This pilot accepts only the demonstrated accessibility
   change. Other edits must fail until independently validated. No member
   records, social behavior, identity, privacy, moderation, database,
   Supabase, workflow or production settings are editable by proposals.
3. Preserve the existing protection check. Require enforced independent
   human approval, stale review dismissal, last-push review, code ownership
   and mandatory checks before any future remote draft path. Ordinary
   draft status alone cannot enforce approval. Keep publishing and undo locked.
4. A future separate writer must recheck the current main SHA, complete
   open PR inventory, reserved work and tested diff immediately before
   creating a unique branch and draft. Include unpublished work reported
   by maintainers. The current read-only snapshot cannot detect local
   branches elsewhere or prevent races. Abort on uncertainty. Never
   update another contributor's branch. Any human merge decision requires
   fresh validation and a completed #606 review.
