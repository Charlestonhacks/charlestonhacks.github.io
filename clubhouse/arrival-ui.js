/**
 * A small, optional welcome rail, separate from the adventure scrollback.
 * No profile, storage, analytics or extra network requests. Public services
 * remain reachable before a visitor answers the game's name prompt.
 */
export function arrivalView({ room, mode, eventHandoff = false, events = null }) {
  if (eventHandoff || !['porch', 'lobby'].includes(room) ||
      !(mode === 'normal' || (room === 'porch' && mode === 'name'))) return null;
  const porch = room === 'porch';
  const available = ['ok', 'partial'].includes(events?.status);
  const upcoming = available ? (Array.isArray(events.all) ? events.all : [events.featured, ...(events.others || [])]) : [];
  const eligible = upcoming.filter(e => e && !e.recent && e.title && e.when);
  const event = eligible.find(e => e.isCharlestonHacks) || eligible[0];
  return {
    title: porch ? 'HOST · Welcome to the Clubhouse' : 'HOST · Around the Clubhouse',
    prompt: porch ? 'What brings you here today?' : 'What would you like to do next?',
    exploration: porch ? (mode === 'name' ? 'Enter as guest' : 'Enter the lobby') : 'Explore rooms',
    showGuestbook: !porch,
    event: !porch && event ? 'On the calendar: ' + event.title + ' · ' + event.when : '',
  };
}

export function createArrivalUI({ root, read, actions }) {
  // A cached older page can still run the rest of the Clubhouse.
  if (!root) return { render() {} };
  const get = selector => root.querySelector(selector);
  const title = get('[data-arrival-title]');
  const prompt = get('[data-arrival-prompt]');
  const explore = get('[data-arrival-action="explore"]');
  const guestbook = get('[data-arrival-action="guestbook"]');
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
    prompt.textContent = view.prompt;
    explore.textContent = view.exploration;
    guestbook.hidden = !view.showGuestbook;
    event.hidden = !view.event;
    event.textContent = view.event;
  }

  root.addEventListener('click', e => {
    const action = e.target.closest('[data-arrival-action]')?.dataset.arrivalAction;
    const state = read();
    const view = arrivalView(state);
    if (!view) return;
    if (action === 'events') actions.events();
    else if (action === 'meet') actions.guide('connection');
    else if (action === 'build') actions.guide('creation');
    else if (action === 'newsletters') actions.newsletters();
    else if (action === 'guestbook' && view.showGuestbook) actions.guestbook();
    else if (action === 'explore') {
      if (state.room === 'lobby') actions.guide('exploration');
      else {
        // A deliberate Enter as guest choice uses the existing onboarding path;
        // other shortcuts never answer the name or interests prompt.
        if (state.mode === 'name') actions.run('enter');
        const current = read();
        if (current.mode === 'normal' && current.room === 'porch') actions.run('n');
      }
    }
  });
  return { render };
}
