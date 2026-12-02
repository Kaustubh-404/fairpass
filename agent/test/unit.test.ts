import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverTypedDataAddress, serializeCompactSignature, parseSignature, signatureToCompactSignature, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buyNonce, RECEIVE_WITH_AUTHORIZATION_TYPES, tokenDomain } from '@fairpass/shared';
import {
  bookingLink,
  buyTypedData,
  explainResale,
  explainSale,
  groupVenues,
  isOpenSlot,
  makeLinks,
  normalizeEvent,
  parseWhen,
  ruleViews,
  saleState,
  searchEvents,
  span,
  splitSignature,
  typedDataJson,
  venueMatches,
  venuePromises,
} from '../src/logic.ts';
import { mapLimit } from '../src/chain.ts';
import { cinema, dep, dining, ev, movie, NOW, ORG_A, ORG_B, SALT, trattoria, tUSD } from './fixtures.ts';

// ------------------------------------------------------------------ normalization

test('normalizes getEvent: kind, place, film, token, price', () => {
  const d = dining(5, NOW + 7200);
  assert.equal(d.meta.kind, 'dining');
  assert.equal(d.meta.place?.name, 'Trattoria Roma');
  assert.equal(d.symbol, 'tUSD');
  assert.equal(d.price, 1_000_000n);
  assert.equal(d.free, false);
  const m = movie(6, NOW + 7200);
  assert.equal(m.meta.kind, 'movie');
  assert.equal(m.meta.film?.title, 'Dune: Part Three');
  const f = ev({ id: 7, free: true });
  assert.equal(f.free, true);
  assert.equal(f.symbol, '');
  // A venue kind without a place reads as a plain event.
  assert.equal(ev({ id: 8, metadata: JSON.stringify({ kind: 'dining' }) }).meta.kind, 'event');
});

test('sale state and open slots', () => {
  assert.equal(saleState(ev({ id: 1 }), NOW), 'open');
  assert.equal(saleState(ev({ id: 1, cancelled: true }), NOW), 'cancelled');
  assert.equal(saleState(ev({ id: 1, sold: 100 }), NOW), 'soldout');
  assert.equal(saleState(ev({ id: 1, saleStart: NOW + 10 }), NOW), 'notyet');
  assert.equal(saleState(ev({ id: 1, saleEnd: NOW - 10 }), NOW), 'ended');
  assert.equal(isOpenSlot(ev({ id: 1, saleStart: NOW + 10 }), NOW), true);
  assert.equal(isOpenSlot(ev({ id: 1, sold: 100 }), NOW), false);
});

// ------------------------------------------------------------------ search

test('search keeps upcoming public listings, soonest first, and filters', () => {
  const evs = [
    ev({ id: 1, title: '[test] Rehearsal' }),
    ev({ id: 2, title: 'Past show', start: NOW - 20_000 }),
    ev({ id: 3, title: 'Cancelled gig', cancelled: true }),
    ev({ id: 4, title: 'Jazz Night', start: NOW + 3 * 86_400 }),
    ev({ id: 5, title: 'Rock Night', start: NOW + 86_400, metadata: JSON.stringify({ venue: 'Arena', city: 'Mumbai', category: 'concert' }) }),
    dining(6, NOW + 2 * 86_400),
    movie(7, NOW + 4 * 86_400),
    ev({ id: 8, title: 'Running now', start: NOW - 600 }), // started, not ended: still upcoming
  ];
  const all = searchEvents(evs, {}, NOW, 50);
  assert.deepEqual(all.items.map((e) => Number(e.id)), [8, 5, 6, 4, 7]);
  assert.equal(all.total, 5);

  const ids = (f: Parameters<typeof searchEvents>[1], limit = 50) => searchEvents(evs, f, NOW, limit).items.map((e) => Number(e.id));
  assert.deepEqual(ids({ kind: 'dining' }), [6]);
  assert.deepEqual(ids({ kind: 'movie' }), [7]);
  assert.deepEqual(ids({ city: 'mumbai' }), [5]);
  assert.deepEqual(ids({ city: 'indiranagar' }), [6], 'city also matches the venue area');
  assert.deepEqual(ids({ query: 'ITALIAN' }), [6], 'tags match, case-insensitive');
  assert.deepEqual(ids({ query: 'pizza indiranagar' }), [6], 'every word must match somewhere');
  assert.deepEqual(ids({ query: 'pizza mumbai' }), []);
  assert.deepEqual(ids({ query: 'dune' }), [7], 'film title');
  assert.deepEqual(ids({ query: 'night' }), [5, 4]);
  assert.deepEqual(ids({ from: NOW + 2 * 86_400 }), [6, 4, 7]);
  assert.deepEqual(ids({ to: NOW + 86_400 }), [8, 5]);
  assert.deepEqual(ids({}, 2), [8, 5]);
  assert.equal(searchEvents(evs, {}, NOW, 2).total, 5, 'total counts all matches');
});

test('parseWhen: ISO dates, bare dates include the whole day for `to`', () => {
  assert.equal(parseWhen('2026-12-24'), Date.UTC(2026, 11, 24) / 1000);
  assert.equal(parseWhen('2026-12-24', true), Date.UTC(2026, 11, 24) / 1000 + 86_399);
  assert.equal(parseWhen('2026-12-24T19:00:00Z', true), Date.UTC(2026, 11, 24, 19) / 1000);
  assert.equal(parseWhen('2026-12-24T19:00:00+05:30'), Date.UTC(2026, 11, 24, 13, 30) / 1000);
  assert.throws(() => parseWhen('next friday'), /not an ISO date/);
});

test('span: the end date only when it differs', () => {
  const t = Date.UTC(2026, 11, 15, 19, 30) / 1000;
  assert.equal(span(t, t + 3 * 3600, 'UTC'), 'Tue, 15 Dec 2026, 19:30 UTC to 22:30 UTC');
  assert.equal(span(t, t + 6 * 3600, 'UTC'), 'Tue, 15 Dec 2026, 19:30 UTC to Wed, 16 Dec 2026, 01:30 UTC');
  assert.equal(span(t, t + 3 * 3600, 'Asia/Kolkata'), 'Wed, 16 Dec 2026, 01:00 GMT+5:30 to 04:00 GMT+5:30');
});

// ------------------------------------------------------------------ venues

test('groups venue slots by organizer and place id', () => {
  const evs = [
    dining(10, NOW + 3 * 3600),
    dining(11, NOW + 2 * 3600),
    dining(12, NOW - 7200), // past: left out
    dining(13, NOW + 5 * 3600, { sold: 6 }), // full: grouped, but not an open slot
    // Same place id, different organizer: a different restaurant.
    dining(14, NOW + 3600, { organizer: ORG_B }, { ...trattoria, name: 'Other Trattoria' }),
    // Same organizer in lowercase still groups together; the newest slot's details win.
    dining(15, NOW + 4 * 3600, { organizer: ORG_A.toLowerCase() as Address }, { ...trattoria, name: 'Trattoria Roma (new)' }),
    movie(20, NOW + 6 * 3600),
    movie(21, NOW + 5 * 3600),
    ev({ id: 30 }), // a normal event: not a venue
    dining(31, NOW + 3600, { title: '[test] table' }),
  ];
  const groups = groupVenues(evs, NOW);
  assert.equal(groups.length, 3);
  const [other, roma, pvr] = groups; // sorted by the next slot
  assert.equal(other.place.name, 'Other Trattoria');
  assert.equal(other.organizer, ORG_B);
  assert.equal(roma.place.name, 'Trattoria Roma (new)');
  assert.equal(roma.key, `${ORG_A.toLowerCase()}/trattoria`);
  assert.deepEqual(roma.slots.map((s) => Number(s.id)), [11, 10, 15, 13]);
  assert.deepEqual(roma.slots.filter((s) => isOpenSlot(s, NOW)).map((s) => Number(s.id)), [11, 10, 15]);
  assert.equal(pvr.kind, 'movie');
  assert.deepEqual(pvr.films.map((f) => f.id), ['dune-3']);
  assert.deepEqual(pvr.slots.map((s) => Number(s.id)), [21, 20]);

  assert.equal(venueMatches(roma, { kind: 'dining' }), true);
  assert.equal(venueMatches(roma, { kind: 'play' }), false);
  assert.equal(venueMatches(roma, { city: 'bengaluru' }), true);
  assert.equal(venueMatches(roma, { query: 'pizza' }), true);
  assert.equal(venueMatches(pvr, { query: 'dune imax' }), true);
  assert.equal(venueMatches(pvr, { query: 'pizza' }), false);
});

// ------------------------------------------------------------------ links

test('builds app links', () => {
  const l = makeLinks('https://fairpass.example/');
  assert.equal(l.event(3n), 'https://fairpass.example/#/e/3');
  assert.equal(l.venue(ORG_A, 'trattoria'), `https://fairpass.example/#/v/${ORG_A}/trattoria`);
  assert.equal(l.film('dune-3'), 'https://fairpass.example/#/movies/dune-3');
  assert.equal(l.pay(ORG_A, 'trattoria'), `https://fairpass.example/#/pay/${ORG_A}/trattoria`);
  assert.equal(l.ticket(42), 'https://fairpass.example/#/me/42');
  // Tables and courts are booked on the venue page with the slot preselected; screenings and events on the event page.
  assert.equal(bookingLink(l, dining(9, NOW + 3600)), `https://fairpass.example/#/v/${ORG_A}/trattoria?slot=9`);
  assert.equal(bookingLink(l, movie(10, NOW + 3600)), 'https://fairpass.example/#/e/10');
  assert.equal(bookingLink(l, ev({ id: 11 })), 'https://fairpass.example/#/e/11');
});

// ------------------------------------------------------------------ rules and verdicts

test('rules in words name the enforcing chip', () => {
  const d = ruleViews(dep, dining(5, NOW + 7200), 'UTC');
  assert.equal(d[0].rule, 'Table deposit');
  assert.match(d[0].detail, /1\.00 tUSD deposit holds one table/);
  assert.equal(d[0].enforcedBy, `Sale chip (TapeOut circuit #${dep.saleChip})`);
  assert.ok(d.some((r) => r.enforcedBy.startsWith('Door chip')));
  assert.ok(!d.some((r) => /not a chip rule/.test(r.detail)), 'venue promises are not listed as chip rules');
  assert.deepEqual(venuePromises(dining(5, NOW + 7200)).length, 1);
  const e = ruleViews(dep, ev({ id: 1, capacity: 200, walletLimit: 4 }), 'UTC');
  assert.equal(e[0].rule, 'Sale');
  assert.match(e[0].detail, /200 tickets, at most 4 per wallet/);
  assert.ok(e.some((r) => r.rule === 'Resale cap' && r.enforcedBy.startsWith('Resale chip')));
  assert.equal(venuePromises(ev({ id: 1 })).length, 0);
});

test('explains Sale chip verdicts', () => {
  const e = ev({ id: 1, walletLimit: 4, capacity: 10, sold: 8 });
  assert.match(explainSale(e, 1, NOW, true), /^Allowed: .*2 left, 10\.00 tUSD.*pass a buyer address/);
  assert.match(explainSale(e, 2, NOW, true, 1), /this wallet has bought 1/);
  assert.match(explainSale(e, 3, NOW, false, 3), /per-wallet limit is 4 and this wallet has already bought 3, so it can buy 1 more/);
  assert.match(explainSale(e, 3, NOW, false, 0), /only 2 left/);
  assert.match(explainSale(ev({ id: 1, cancelled: true }), 1, NOW, false), /cancelled/);
  assert.match(explainSale(ev({ id: 1, saleStart: NOW + 3600 }), 1, NOW, false), /have not opened yet/);
  assert.match(explainSale(ev({ id: 1, saleEnd: NOW - 1 }), 1, NOW, false), /sales closed/);
  assert.match(explainSale(ev({ id: 1, sold: 100 }), 1, NOW, false), /sold out/);
});

test('explains Resale chip verdicts', () => {
  const face = ev({ id: 1, priceCents: 2000, capCode: 1 });
  assert.match(explainResale(face, 20_000_000n, NOW, true), /^Allowed: .*20\.00 tUSD.*cap 20\.00 tUSD/);
  assert.match(explainResale(face, 22_500_000n, NOW, false), /22\.50 tUSD is above the locked cap of 20\.00 tUSD/);
  const plus25 = ev({ id: 1, priceCents: 2000, capCode: 4 });
  assert.match(explainResale(plus25, 30_000_000n, NOW, false), /above the locked cap of 25\.00/);
  assert.match(explainResale(ev({ id: 1, capCode: 0 }), 1_000_000n, NOW, false), /switched off/);
  assert.match(explainResale(ev({ id: 1, free: true }), 1_000_000n, NOW, false), /free tickets can never be resold/);
  const late = ev({ id: 1, start: NOW + 600, resaleCutoff: 3600 });
  assert.match(explainResale(late, 10_000_000n, NOW, false), /resale closed/);
});

// ------------------------------------------------------------------ typed data and signatures

test('builds the EIP-3009 typed data bound by buyNonce, and a signature over it recovers to the buyer', async () => {
  const account = privateKeyToAccount(generatePrivateKey()); // throwaway key, test only
  const p = { dep, token: tUSD, eventId: 7n, qty: 2, buyer: account.address, value: 20_000_000n, validBefore: 1_900_000_000n, salt: SALT };
  const td = buyTypedData(p);
  assert.deepEqual(td.domain, tokenDomain(tUSD, 1952));
  assert.deepEqual(td.domain, { name: 'FairPass Test Dollar', version: '1', chainId: 1952, verifyingContract: tUSD.address });
  assert.equal(td.types, RECEIVE_WITH_AUTHORIZATION_TYPES);
  assert.equal(td.primaryType, 'ReceiveWithAuthorization');
  assert.equal(td.message.to, dep.fairpass);
  assert.equal(td.message.from, account.address);
  assert.equal(td.message.validAfter, 0n);
  assert.equal(td.message.nonce, buyNonce(dep.fairpass, 7n, 2, account.address, SALT, 1952));
  // Any change to qty, buyer or salt changes the nonce, so the payment cannot be reused for another purchase.
  assert.notEqual(buyTypedData({ ...p, qty: 3 }).message.nonce, td.message.nonce);
  assert.notEqual(buyTypedData({ ...p, salt: `0x${'cd'.repeat(32)}` }).message.nonce, td.message.nonce);

  const j = typedDataJson(td);
  assert.deepEqual(j.message, { ...td.message, value: '20000000', validAfter: '0', validBefore: '1900000000' });
  assert.doesNotThrow(() => JSON.stringify(j));

  const sig = await account.signTypedData(td);
  const { v, r, s } = splitSignature(sig);
  assert.ok(v === 27 || v === 28);
  assert.equal(await recoverTypedDataAddress({ ...td, signature: { r, s, yParity: v - 27 } }), account.address);
  // A signature over different values recovers to someone else.
  const other = buyTypedData({ ...p, qty: 1 });
  assert.notEqual(await recoverTypedDataAddress({ ...other, signature: sig }), account.address);
});

test('splits 65-byte (v 27/28 or 0/1) and 64-byte compact signatures', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const sig = await account.signMessage({ message: 'fairpass' });
  const want = splitSignature(sig);
  const parsed = parseSignature(sig);
  assert.equal(want.r, parsed.r);
  assert.equal(want.s, parsed.s);
  assert.equal(want.v, Number(parsed.v));
  // v as 0/1 instead of 27/28
  const low = `${sig.slice(0, 130)}${(want.v - 27).toString(16).padStart(2, '0')}` as Hex;
  assert.deepEqual(splitSignature(low), want);
  // EIP-2098 compact
  const compact = serializeCompactSignature(signatureToCompactSignature(parsed));
  assert.equal(compact.length, 2 + 128);
  assert.deepEqual(splitSignature(compact), want);
  assert.throws(() => splitSignature('0x1234'), /65 bytes/);
});

test('mapLimit keeps order, caps concurrency and keeps errors', async () => {
  let active = 0;
  let peak = 0;
  const res = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    if (x === 4) throw new Error('four');
    return x * 10;
  });
  assert.equal(peak, 3);
  assert.deepEqual(res.map((r) => (r.status === 'fulfilled' ? r.value : 'err')), [10, 20, 30, 'err', 50, 60, 70]);
});
