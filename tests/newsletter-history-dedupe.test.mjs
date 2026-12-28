import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPreviouslyPublishedStories } from '../clubhouse/newsletter-editor.js';

test('suppresses the same Serval office announcement from a different publisher', () => {
 const history=[{canonical_url:'https://www.serval.com/blog/new-york-austin-charleston',title:"We're opening offices in New York, Austin, and Charleston."}];
 const items=[{type:'News',title:'San Francisco software maker Serval opens a Charleston office',detail:'Serval is establishing a new office at Morrison Yard in Charleston.',url:'https://chsbusinessreport.com/stories/serval-morrison-yard-office'}];
 assert.equal(filterPreviouslyPublishedStories(items,history).length,0);
});

test('suppresses the same AithELITE headquarters announcement across URLs', () => {
 const history=[{canonical_url:'https://www.governor.sc.gov/news/2026-12/aithelite-selects-charleston-county-us-headquarters',title:'AithELITE selects Charleston County for US headquarters'}];
 const items=[{type:'News',title:'AithELITE establishes first U.S. headquarters in Charleston',detail:'The college athletics data firm plans an operations center in Charleston County.',url:'https://chsbusinessreport.com/stories/aithelite-charleston-headquarters'}];
 assert.equal(filterPreviouslyPublishedStories(items,history).length,0);
});

test('does not suppress unrelated stories merely because they mention Charleston', () => {
 const history=[{canonical_url:'https://www.serval.com/blog/new-york-austin-charleston',title:"We're opening offices in New York, Austin, and Charleston."}];
 const items=[{type:'News',title:'MUSC announces a new biomedical research program',detail:'A new research initiative is opening in Charleston.',url:'https://example.org/musc-research'}];
 assert.equal(filterPreviouslyPublishedStories(items,history).length,1);
});
