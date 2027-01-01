/** The next real event to mention: CharlestonHacks' own first, otherwise the soonest. */
export function upcomingEvent(events) {
  if (!['ok', 'partial'].includes(events?.status)) return null;
  const upcoming = Array.isArray(events.all) ? events.all : [events.featured, ...(events.others || [])];
  const eligible = upcoming.filter(e => e && !e.recent && e.title && e.when);
  return eligible.find(e => e.isCharlestonHacks) || eligible[0] || null;
}

/**
 * A small, optional welcome rail, separate from the adventure scrollback.
 * No profile, storage, analytics or extra network requests. Public services
 * remain reachable before a visitor answers the game's name prompt.
 */
export function arrivalView({ room, mode, eventHandoff = false, events = null, member = false }) {
  if (eventHandoff || !['porch', 'lobby'].includes(room) ||
      !(mode === 'normal' || (room === 'porch' && mode === 'name'))) return null;
  const porch = room === 'porch';
  const event = upcomingEvent(events);
  return {
    title: porch ? 'HOST · Welcome to the Clubhouse' : 'HOST · Join in',
    exploration: porch ? (mode === 'name' ? 'Enter as guest' : 'Enter the lobby') : '',
    visibleActions: porch ? ['explore', 'meet', 'events'] : ['guestbook', 'build', 'events', 'newsletters'],
    labels: porch ? { explore: mode === 'name' ? 'Enter as guest' : 'Enter the lobby', meet: 'Connect', events: "What's happening" } : {
      guestbook: 'Say hello', build: 'Find something to build', events: 'Attend an event', newsletters: 'Read newsletters',
    },
    hints: porch ? {} : {
      guestbook: member ? 'Introduce yourself or ask a question' : 'Guestbook · member sign-in',
      build: member ? 'Browse real projects' : 'Browse public community needs',
      events: 'See dates and RSVP links',
    },
    event: !porch && event ? 'On the calendar: ' + event.title + ' · ' + event.when : '',
  };
}

export function createArrivalUI({ root, read, actions }) {
  // A cached older page can still run the rest of the Clubhouse.
  if (!root) return { render() {} };
  const get = selector => root.querySelector(selector);
  const title = get('[data-arrival-title]');
  const prompt = get('[data-arrival-prompt]');
  const buttons = ['explore', 'meet', 'events', 'build', 'newsletters', 'guestbook']
    .map(action => [action, get('[data-arrival-action="' + action + '"]')]);
  const event = get('[data-arrival-event]');
  let key = null;

  function render() {
    const view = arrivalView(read());
    const nextKey = JSON.stringify(view);
    if (nextKey === key) return;
    key = nextKey;
    root.hidden = !view;
    if (!view) return;
    title.textContent = view.title;
    if (prompt) prompt.hidden = true;
    root.setAttribute?.('data-engagement-view', view.exploration ? 'porch' : 'lobby');
    for (const [action, button] of buttons) {
      if (!button) continue;
      button.hidden = !view.visibleActions.includes(action);
      if (button.hidden) continue;
      const label = button.querySelector?.('[data-arrival-label]');
      const hint = button.querySelector?.('[data-arrival-hint]');
      if (label) label.textContent = view.labels[action];
      else button.textContent = view.labels[action]; // older cached HTML
      if (hint) {
        hint.textContent = view.hints[action] || '';
        hint.hidden = !view.hints[action];
      }
    }
    if (event) {
      event.hidden = !view.event;
      event.textContent = view.event;
    }
  }

  root.addEventListener('click', e => {
    const action = e.target.closest('[data-arrival-action]')?.dataset.arrivalAction;
    const state = read();
    const view = arrivalView(state);
    if (!view || !view.visibleActions.includes(action)) return;
    if (action === 'events') actions.events();
    else if (action === 'meet') actions.guide('connection');
    else if (action === 'newsletters') actions.newsletters();
    else if (action === 'guestbook') actions.guestbook();
    else if (action === 'build') {
      // The explicit click opens a real destination, not a fictional task.
      actions.run('go to workshop');
      const current = read();
      if (current.room === 'workshop' && current.mode === 'normal' && !current.eventHandoff) {
        actions.run(current.member ? 'projects' : 'needs');
      }
    }
    else if (action === 'explore') {
      // A deliberate entry uses the existing onboarding path; other shortcuts
      // never answer the name or interests prompt.
      if (state.mode === 'name') actions.run('enter');
      const current = read();
      if (current.mode === 'normal' && current.room === 'porch') actions.run('n');
    }
  });
  return { render };
}
