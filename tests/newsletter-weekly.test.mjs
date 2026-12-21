import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, markdownToHtml, insertNewsletterIssue } from '../scripts/newsletter-weekly.mjs';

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
