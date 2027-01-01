/**
 * clubhouse/swag.js
 * The swag vote: the same public tally (swag_votes) and policies as /swag.html, which anyone may read
 * and add to. No names, accounts or text are read or written, only how many votes a thing has.
 */
/** The same things, pictures and names of record as /swag.html, so votes add up across both. */
export const SWAG = [
  { key: 'T-Shirt', name: 'T-shirt', image: '/icons/tshirt.webp' }, { key: 'Sticker', name: 'Sticker', image: '/icons/sticker.webp' },
  { key: 'Hat1', name: 'Hat', image: '/icons/hat1.webp' }, { key: 'Hat2', name: 'Other hat', image: '/icons/hat2.webp' },
  { key: 'Hoodie', name: 'Hoodie', image: '/icons/hoodie.webp' }, { key: 'Mug', name: 'Mug', image: '/icons/mug1.webp' },
  { key: 'Gauntlet', name: 'Gauntlet', image: '/icons/gauntlet.webp' },
];

/** { key: votes } for everything in the shop. */
export async function readVotes(client) {
  const r = await client.from('swag_votes').select('swag, votes');
  if (r.error) throw r.error;
  return Object.fromEntries([...SWAG.map((i) => [i.key, 0]), ...(r.data || []).map((v) => [v.swag, v.votes])]);
}
/** Adds one vote for a listed thing and returns its new total. */
export async function addVote(client, key) {
  if (!SWAG.some((i) => i.key === key)) throw new Error('Not in the shop');
  const now = await client.from('swag_votes').select('votes').eq('swag', key).maybeSingle();
  if (now.error) throw now.error;
  const votes = (now.data ? now.data.votes : 0) + 1;
  const r = now.data ? await client.from('swag_votes').update({ votes }).eq('swag', key) : await client.from('swag_votes').insert([{ swag: key, votes }]);
  if (r.error) throw r.error;
  return votes;
}
