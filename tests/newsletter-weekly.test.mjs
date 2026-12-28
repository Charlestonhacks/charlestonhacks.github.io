import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, markdownToHtml, insertNewsletterIssue } from '../scripts/newsletter-weekly.mjs';
import { filterPublished } from '../supabase/functions/newsletter-generate/handler.js';

test('escapes unsafe HTML and only renders HTTPS Markdown links', () => {
  const html = markdownToHtml('<script>alert(1)</script> [safe](https://example.org/story) [bad](javascript:alert(1))');
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<a href="https:\/\/example.org\/story">safe<\/a>/);
  assert.equal(html.includes('javascript:'), false);
});

test('renders paragraphs, headings, and lists without losing text', () => {
  const html = markdownToHtml('# Main story\n\nA paragraph.\n\n- One\n- Two');
  assert.match(html, /<h2>Main story<\/h2>/);
  assert.match(html, /<p>A paragraph\.<\/p>/);
  assert.match(html, /<ul><li>One<\/li><li>Two<\/li><\/ul>/);
});

test('inserts a new issue before older issues and is idempotent', () => {
  const original = '<main>\n  <article class="issue" data-week="2026-12-18"><h2>Old</h2></article>\n</main>';
  const issue = { week: '2026-12-25', dateLabel: 'December 25, 2026', subject: 'New issue', body: 'Fresh story.' };
  const once = insertNewsletterIssue(original, issue);
  assert.ok(once.indexOf('data-week="2026-12-25"') < once.indexOf('data-week="2026-12-18"'));
  assert.equal(insertNewsletterIssue(once, issue), once);
});

test('escapes issue metadata', () => {
  assert.equal(escapeHtml('<b>title</b>'), '&lt;b&gt;title&lt;/b&gt;');
});

test('server-side generation excludes Serval and AithELITE repeats across publishers', () => {
  const history = [
    { canonical_url: 'https://www.serval.com/blog/new-york-austin-charleston', title: "We're opening offices in New York, Austin, and Charleston." },
    { canonical_url: 'https://www.governor.sc.gov/news/2026-12/aithelite-selects-charleston-county-us-headquarters', title: 'AithELITE selects Charleston County for US headquarters' }
  ];
  const incoming = [
    { type: 'News', title: 'San Francisco software maker Serval opens a Charleston office', detail: 'Serval is establishing a new office at Morrison Yard in Charleston.', url: 'https://chsbusinessreport.com/stories/serval-morrison-yard-office' },
    { type: 'News', title: 'AithELITE establishes first U.S. headquarters in Charleston', detail: 'The college athletics data firm plans an operations center in Charleston County.', url: 'https://chsbusinessreport.com/stories/aithelite-charleston-headquarters' },
    { type: 'News', title: 'MUSC announces a new biomedical research program', detail: 'A new research initiative is opening in Charleston.', url: 'https://example.org/musc-research' }
  ];
  assert.deepEqual(filterPublished(incoming, history).map(x => x.title), ['MUSC announces a new biomedical research program']);
});

test('server-side generation rejects ambiguous Microsoft Mount Pleasant data-center claims', () => {
  const incoming = [
    { type: 'News', title: 'Microsoft activates hyperscale data center in Mount Pleasant', detail: 'The new data center is now operating in Mount Pleasant.', url: 'https://example.org/microsoft-mount-pleasant' },
    { type: 'News', title: 'Microsoft expands South Carolina research operations', detail: 'A new research office is opening in South Carolina.', url: 'https://example.org/microsoft-sc' }
  ];
  assert.deepEqual(filterPublished(incoming, []).map(x => x.title), ['Microsoft expands South Carolina research operations']);
});
