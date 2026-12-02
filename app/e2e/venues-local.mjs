// Browser run of the venue flows on a local X Layer fork with seeded venues (tools: seed:venues).
//   BASE=http://127.0.0.1:4173/ RPC=http://127.0.0.1:8545 CHAIN_ID=196 SHOTS=/tmp/shots node e2e/venues-local.mjs
// A guest with zero OKB books a table, picks cinema seats, then pays and splits a bill. Screenshots
// of every screen go to $SHOTS (phone and desktop).
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'module';
import { withWallet } from './injected-wallet.mjs';
const require = createRequire(import.meta.url);
const { generatePrivateKey, privateKeyToAccount } = require('viem/accounts');
const { encodeAbiParameters, keccak256, toHex } = require('viem');

const BASE = process.env.BASE || 'http://127.0.0.1:4173/';
const RPC = process.env.RPC || 'http://127.0.0.1:8545';
const SHOTS = process.env.SHOTS || './shots';
const USDT0 = '0x779Ded0c9e1022225f8E0630b35a9b54bE713736';
mkdirSync(SHOTS, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const errors = [];

async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const fund = (addr, units) =>
  rpc('anvil_setStorageAt', [USDT0, keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [addr, 51n])), toHex(units, { size: 32 })]);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
async function person(width, height, pk = generatePrivateKey()) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: width < 600, isMobile: width < 600 });
  await withWallet(ctx, pk);
  await ctx.addInitScript(() => {
    localStorage.setItem('fairpass:lang', 'en');
    localStorage.setItem('fairpass:city', '');
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text().slice(0, 200)}`));
  return { p, address: privateKeyToAccount(pk).address };
}
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const settle = (p, ms = 1200) => p.waitForTimeout(ms);

// ---------------------------------------------------------------- phone guest
const g = await person(390, 844);
await fund(g.address, 200_000_000n);
log('guest', g.address, '(0 OKB, 200 USDT0)');
const { p } = g;

await p.goto(BASE + '#/');
await p.locator('#goout').waitFor();
await p.locator('.goout a').first().waitFor();
await p.getByRole('heading', { name: 'Book a table' }).waitFor({ timeout: 30_000 });
await settle(p);
await shot(p, 'm-home');
log('home: Go out section with tables, courts and films');

// Dining list → venue → book a table
await p.goto(BASE + '#/dining');
await p.getByText('Juniper Table').first().waitFor({ timeout: 30_000 });
await shot(p, 'm-dining');
await p.getByText('Juniper Table').first().click();
await p.getByRole('heading', { name: 'Juniper Table' }).waitFor();
await p.locator('.slot:not([disabled])').first().click();
await p.getByRole('heading', { name: 'Book this table' }).waitFor();
await p.locator('.stamp').first().waitFor();
await settle(p, 2500);
await shot(p, 'm-venue');
await p.getByRole('button', { name: /^Pay 2\.00 USDT0$/ }).click();
await p.getByRole('heading', { name: 'Your ticket' }).waitFor({ timeout: 90_000 });
log('table booked:', (await p.locator('.ticket__title').first().innerText()).trim());
await shot(p, 'm-venue-booked');

// Movies → film → show → seats
await p.goto(BASE + '#/movies');
await p.getByText('Copper Lanterns').first().waitFor({ timeout: 30_000 });
await shot(p, 'm-movies');
await p.getByText('Copper Lanterns').first().click();
await p.getByRole('heading', { name: 'Copper Lanterns' }).waitFor();
await p.locator('.slot:not([disabled])').first().click();
await p.locator('.seatmap').waitFor({ timeout: 30_000 });
const free = p.locator('.seatmap .seat:not([disabled])');
await free.first().waitFor();
const [s1, s2] = [await free.nth(0).getAttribute('aria-label'), await free.nth(1).getAttribute('aria-label')];
await free.nth(0).click();
await p.getByRole('button', { name: s2, exact: true }).click();
await p.getByRole('heading', { name: `Seats ${[s1, s2].sort().join(', ')}` }).waitFor();
await settle(p, 2500);
await shot(p, 'm-film-seats');
await p.getByRole('button', { name: /^Pay 8\.00 USDT0$/ }).click();
await p.getByRole('heading', { name: 'Your tickets' }).waitFor({ timeout: 90_000 });
const firstTicket = await p.locator('a.ticket').first().getAttribute('href');
log('seats bought; first ticket', firstTicket);
await p.goto(BASE + firstTicket);
await p.locator('dl.kv').getByText([s1, s2].sort()[0], { exact: true }).waitFor({ timeout: 30_000 });
await shot(p, 'm-ticket-seat');
log('ticket page shows seat', [s1, s2].sort()[0]);

// The same seats are now taken for everyone
const other = await person(390, 844);
await other.p.goto(BASE + '#/movies/copper-lanterns');
await other.p.locator('.slot:not([disabled])').first().click();
await other.p.locator('.seatmap').waitFor({ timeout: 30_000 });
await other.p.getByRole('button', { name: `${s1}, taken` }).waitFor({ timeout: 20_000 });
log('another guest sees', s1, 'and', s2, 'as taken');

// Pay and split a bill at the restaurant
await p.goto(BASE + '#/dining');
await p.getByText('Juniper Table').first().click();
await p.getByRole('link', { name: 'Pay the bill' }).click();
await p.getByLabel(/Bill amount/).fill('25.50');
await p.getByRole('button', { name: 'One more' }).click();
await settle(p, 800);
await shot(p, 'm-pay');
await p.getByRole('button', { name: /^Pay my share: 12\.75 USDT0$/ }).click();
await p.getByRole('heading', { name: 'Your share is paid' }).waitFor({ timeout: 90_000 });
const splitLink = await p.locator('input[readonly]').inputValue();
log('share paid; split link', splitLink.replace(BASE, '/'));
await other.p.goto(splitLink);
await fund(other.address, 50_000_000n);
await other.p.getByText(/1 of 2 paid/).waitFor({ timeout: 30_000 });
await other.p.getByRole('button', { name: /^Pay my share: 12\.75 USDT0$/ }).click();
await other.p.getByText('The whole bill is paid. Thanks!').waitFor({ timeout: 90_000 });
await shot(other.p, 'm-split-done');
log('second friend paid; bill fully paid');

// ---------------------------------------------------------------- desktop + organizer
const orgPk = process.env.ORGANIZER_KEY;
const d = await person(1280, 900, orgPk || undefined);
await d.p.goto(BASE + '#/');
await d.p.getByRole('heading', { name: 'Now showing' }).waitFor({ timeout: 30_000 });
await settle(d.p);
await shot(d.p, 'd-home');
await d.p.goto(BASE + '#/play');
await d.p.getByText('Rally Point').first().click();
await d.p.getByRole('heading', { name: 'Rally Point' }).waitFor();
await d.p.locator('.slot:not([disabled])').first().click();
await settle(d.p, 2500);
await shot(d.p, 'd-court');
await d.p.goto(BASE + '#/list/dining');
await d.p.getByRole('heading', { name: 'List your venue' }).waitFor();
await d.p.getByLabel('Name', { exact: true }).fill('Demo Bistro');
await d.p.getByLabel('City').fill('Bengaluru');
await settle(d.p, 600);
await shot(d.p, 'd-list');
if (orgPk) {
  await d.p.goto(BASE + '#/org');
  await d.p.getByRole('heading', { name: 'Your venues' }).waitFor({ timeout: 30_000 });
  await d.p.getByText(/bills paid/).first().waitFor({ timeout: 30_000 });
  await settle(d.p, 1500);
  await shot(d.p, 'd-org');
  log('organizer dashboard shows venues and bills');
}

await browser.close();
if (errors.length) {
  console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log('VENUE FLOWS OK');
