/**
 * Clubhouse Bulletin Board: a simple editorial corkboard using the Yarn Wall's cork treatment.
 * The public newsletter archive remains the source of truth; this view only presents its editions.
 */
export function createBulletinBoardView({ doc = document, win = window, onOpen = () => {} } = {}) {
  let root = null;
  let lastFocus = null;
  const archiveUrl = '/newsletter-archive.html';
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(doc.createElement(tag), props);
    children.forEach(child => child && node.append(child));
    return node;
  };
  function close() {
    if (!root || root.hidden) return;
    root.hidden = true;
    doc.body.classList.remove('bb-open');
    if (lastFocus?.isConnected) lastFocus.focus();
  }
  function build() {
    root = el('section', { id: 'bulletinBoardView', className: 'bb', hidden: true });
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'bbTitle');
    const closeButton = el('button', { type: 'button', className: 'bb-close', textContent: 'Close' });
    closeButton.addEventListener('click', close);
    const heading = el('h2', { id: 'bbTitle', textContent: 'The Bulletin Board' });
    const head = el('header', { className: 'bb-head' }, heading, closeButton);
    const stage = el('div', { className: 'bb-stage' });
    stage.setAttribute('aria-live', 'polite');
    const intro = el('p', { className: 'bb-intro', textContent: 'Pinned here: stories and updates from CharlestonHacks.' });
    const papers = el('div', { className: 'bb-papers' });
    const foot = el('footer', { className: 'bb-foot' });
    const archive = el('a', { className: 'bb-archive', href: archiveUrl, textContent: 'Browse the newsletter archive' });
    const status = el('p', { className: 'bb-status', role: 'status', textContent: 'Loading the latest editions…' });
    foot.append(archive, status);
    stage.append(intro, papers);
    root.append(head, stage, foot);
    doc.body.append(root);
    doc.addEventListener('keydown', e => {
      if (root.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'Tab') {
        const focusable = [...root.querySelectorAll('button, a[href]')].filter(node => !node.disabled && node.getClientRects().length);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    return { papers, status, archive };
  }
  function paperFor(issue, index) {
    const date = issue.querySelector('.date')?.textContent?.trim() || '';
    const title = issue.querySelector('h2')?.textContent?.trim() || 'CharlestonHacks newsletter';
    const summary = issue.querySelector('.newsletter-body p, p:not(.date)')?.textContent?.trim() || 'Read this edition in the newsletter archive.';
    const week = issue.getAttribute('data-week') || '';
    const safeWeek = /^\\d{4}-\\d{2}-\\d{2}$/.test(week) ? week : '';
    const link = el('a', { className: 'bb-paper' + (index === 0 ? ' bb-paper-feature' : ''), href: archiveUrl + (safeWeek ? '#issue-' + safeWeek : '') });
    const pin = el('span', { className: 'bb-pin' });
    pin.setAttribute('aria-hidden', 'true');
    link.append(pin);
    if (date) link.append(el('time', { textContent: date }));
    link.append(el('h3', { textContent: title }), el('p', { textContent: summary.slice(0, 230) + (summary.length > 230 ? '…' : '') }));
    link.setAttribute('aria-label', (index === 0 ? 'Latest newsletter: ' : 'Newsletter: ') + title);
    return link;
  }
  async function load() {
    if (!root) build();
    const { papers, status } = { papers: root.querySelector('.bb-papers'), status: root.querySelector('.bb-status') };
    papers.replaceChildren();
    status.textContent = 'Loading the latest editions…';
    try {
      const response = await win.fetch(archiveUrl, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
      if (!response.ok) throw new Error('Archive unavailable');
      const html = await response.text();
      const parsed = new win.DOMParser().parseFromString(html, 'text/html');
      const issues = [...parsed.querySelectorAll('article.issue')];
      issues.forEach((issue, index) => papers.append(paperFor(issue, index)));
      status.textContent = issues.length ? (issues.length === 1 ? '1 published edition' : issues.length + ' published editions') : 'No editions are published yet.';
      if (!issues.length) papers.append(el('a', { className: 'bb-paper bb-paper-feature', href: archiveUrl, textContent: 'Open the newsletter archive' }));
    } catch (_) {
      status.textContent = 'The archive could not be loaded just now.';
      papers.append(el('a', { className: 'bb-paper bb-paper-feature', href: archiveUrl, textContent: 'Open the newsletter archive' }));
    }
  }
  async function open() {
    if (!root) build();
    lastFocus = doc.activeElement;
    root.hidden = false;
    doc.body.classList.add('bb-open');
    onOpen();
    root.querySelector('.bb-close').focus();
    await load();
  }
  return { open, close };
}
