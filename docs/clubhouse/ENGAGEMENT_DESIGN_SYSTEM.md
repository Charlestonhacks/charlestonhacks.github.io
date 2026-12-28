# Clubhouse Engagement Design System

**Purpose:** help a curious Charleston visitor find a real person, contribution, or gathering without turning the Clubhouse into a dashboard. The adventure is an invitation, not an onboarding requirement.

## Experience principles

- **Room first.** The map is home; HOST is a guide, not a second navigation system. Introduce one clear next step in context. Keep optional tools discoverable under native disclosures and existing room objects.
- **One meaningful action.** Prefer an action a person can complete to a vague instruction to explore. Opening a room, clicking a button, and earning a fictional milestone are not evidence of real community participation.
- **Real, never simulated.** Distinguish the fictional adventure from verified public events, published needs, and permissioned member services. Do not invent people, projects, activity counts, attendance, or urgency.
- **Agency and trust.** Guests can enter and browse public resources without registering. Explain membership before a sign-in gate; leave sign-in, posting, joining, and RSVPs explicitly voluntary. Use existing consent, access, and moderation rules.
- **Retro, readable, responsive.** Keep the VT323 terminal type, amber and warm brown palette, existing green real-world cues, native buttons, paper bulletin board, and command line. Use text as well as color to convey state. No decorative badges or duplicate menus. Prefer simple borders, visible keyboard focus, touch targets at least 44 CSS px for primary actions, wrapping labels, and no motion required to navigate. Secondary actions may be disclosed or styled as plain text. Test real screens at narrow widths, keyboard-only and zoom; do not trade access for atmosphere.

## First meaningful action: Lobby

The existing collapsible HOST rail offers three actions, not a new menu or pop-up. It appears only in ordinary Lobby play, not while answering game prompts or returning from a Nearify event.

| Action | Guest | Active member | Real outcome |
| --- | --- | --- | --- |
| Say hello | Guestbook explains member access | Guestbook opens, focusing the composer when ready | Explicitly submitted, successful Guestbook entry |
| Find something to build | Workshop's public community-needs pegboard | Workshop's real project browser | Response to a published need, project join request, interest, or a created project |
| Attend an event | Public HOST calendar | Same calendar | RSVP or attendance, confirmed only by the event provider |
| Read newsletters (secondary) | Bulletin Board | Same | Reading/discovery; not a participation conversion |

The Front Porch still offers a deliberate guest entry, connection guidance, and public events. No forced onboarding, fake activity, new auth flow, or automatic submission. Empty, unavailable, and loading states use the existing destinations.

## Measurement and evaluation

Use available consented, existing analytics only; this release adds no instrumentation. Separate discovery (e.g. Guestbook open and Workshop project/list actions) from a completed contribution (successful Guestbook post, Workshop join request, interest, or project creation). Opening the Calendar is not proof of an RSVP. A public-needs outbound click is not proof of a response. Do not infer a real-world connection from adventure moves or trophies. The existing events do not support a reliable per-visitor first-action funnel across sign-in, confirmed attendance, or universal seven-day retention; do not report those as measured until an appropriate opt-in design and evidence exist.

Evaluation before further expansion:
1. Ask a few first-time visitors to choose one action without coaching; observe whether they understand what happens next and where they are.
2. Test a guest and a signed-in member, including no active profile, empty/unavailable feeds, back/close, keyboard focus, mobile widths, and an event-specific arrival. Never post or RSVP as someone else.
3. If existing consented aggregate counts are available, compare completed participation events with discovery events over a comparable baseline period, noting sample size and seasonal changes. Treat causality as unproven.
4. Iterate only when a specific friction is observed. Keep the compact experience; do not add a streak, mandatory wizard, notification system, or extra navigation rail.

## References

- Nielsen Norman Group, [Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/)
- GOV.UK Design System, [Accordion](https://design-system.service.gov.uk/components/accordion/): keep essential content visible; disclose secondary material.
- W3C, [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/patterns/): native semantics, focus, disclosure and dialog behaviors.
- Joyce and Kraut, [Predicting continued participation in newsgroups](https://academic.oup.com/jcmc/article/11/3/723/4617705): newcomer participation and responses. This is design guidance, not proof of an engagement effect in this community.
- [axe-core](https://github.com/dequelabs/axe-core): useful automated accessibility checks to consider alongside human testing; not a production dependency.
