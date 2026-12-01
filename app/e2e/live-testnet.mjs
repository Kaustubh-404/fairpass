// Browser end-to-end on LIVE X Layer testnet through the real app build.
//   pnpm --filter app build:testnet && (cd app && npx vite preview)   # serves :4173, proxies /api to the relayer
//   RELAYER on :8789 (relayer/.env.testnet), then: FUNDER_KEY=<funded testnet key> node app/e2e/live-testnet.mjs
// Uses fresh wallets behind a standard EIP-6963 provider (the same discovery path as OKX Wallet).
import { chromium } from 'playwright-core';
import { withWallet } from './injected-wallet.mjs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { generatePrivateKey } = require('viem/accounts');
const BASE = process.env.BASE || 'http://127.0.0.1:4173/';
const launch = () => chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const stampText = (page, scope) => (scope ?? page).locator('.stamp').first().innerText();
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const browser = await launch();

async function person(width = 1280) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const account = await withWallet(ctx, generatePrivateKey());
  const p = await ctx.newPage();
  p.on('pageerror', (e) => log('  [pageerror]', e.message));
  p.on('response', async (r) => {
    if (r.url().includes('/api/relay/')) log('  [relay]', r.status(), r.url().split('/api/')[1], (await r.text().catch(() => '')).slice(0, 160));
  });
  await ctx.addInitScript(() => localStorage.setItem('fairpass:lang', 'en'));
  return { p, account };
}
async function faucet(p) {
  await p.goto(BASE + '#/');
  await p.locator('header').getByRole('button', { name: /0x/ }).click();
  const sheet = p.locator('dialog.sheet[open]');
  await sheet.getByRole('button', { name: 'Get test dollars' }).click();
  await p.locator('.toast').first().waitFor({ timeout: 60000 });
  log('  faucet:', (await p.locator('.toast').first().innerText()).replace(/\n/g, ' '));
  await p.waitForTimeout(5000);
  log('  wallet:', (await sheet.locator('dl.kv').innerText()).replace(/\n/g, ' '));
  await sheet.getByRole('button', { name: 'Close' }).click();
}

// 1) Organizer: faucet, then create a paid tUSD event through the wizard. Creating an event is a
//    normal wallet transaction, so the organizer needs a little test OKB: FUNDER_KEY (any funded
//    testnet key) sends it, instead of draining the relayer's faucet drip.
const org = await person();
log('organizer', org.account.address);
if (process.env.FUNDER_KEY) {
  const { createWalletClient, createPublicClient, http, parseEther } = require('viem');
  const { privateKeyToAccount } = require('viem/accounts');
  const c = { id: 1952, name: 'X Layer Testnet', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: ['https://testrpc.xlayer.tech'] } } };
  const w = createWalletClient({ account: privateKeyToAccount(process.env.FUNDER_KEY), chain: c, transport: http() });
  const hash = await w.sendTransaction({ to: org.account.address, value: parseEther('0.003') });
  await createPublicClient({ chain: c, transport: http() }).waitForTransactionReceipt({ hash });
  log('  funded organizer with 0.003 test OKB');
}
await faucet(org.p);
await org.p.goto(BASE + '#/create');
// Titles of events this test creates start with "[test]": the app keeps them off public lists.
await org.p.getByLabel('Event name').fill('[test] Live Testnet Night');
await org.p.getByLabel('Venue').fill('Hall B');
await org.p.getByRole('button', { name: 'Next' }).click();
await org.p.locator('#price').fill('10');
await org.p.getByRole('button', { name: 'Next' }).click();
await org.p.getByRole('button', { name: 'Next' }).click();
await org.p.getByRole('button', { name: 'Next' }).click();
log('review:', (await org.p.locator('main').innerText()).split('\n').filter((l) => /Resale|capped|locked|Refund|payout/i.test(l)).slice(0, 4).join(' | '));
await org.p.getByLabel('I understand these rules can never be changed.').check();
await org.p.getByRole('button', { name: 'Lock the rules and create' }).click();
await org.p.waitForURL(/#\/e\/\d+/, { timeout: 120000 });
const eventUrl = org.p.url();
log('created', eventUrl);

// 2) Buyer: faucet, gasless purchase.
const buyer = await person(390);
log('buyer', buyer.account.address);
await faucet(buyer.p);
await buyer.p.goto(eventUrl);
const buy = buyer.p.locator('section[aria-labelledby="buy"]');
await buy.locator('.stamp--go').waitFor({ timeout: 30000 });
log('buy panel:', (await stampText(buyer.p, buy)).replace(/\n/g, ' '), '|', (await buy.locator('.presign').first().innerText()).replace(/\n/g, ' '));
await buy.getByRole('button', { name: /^Pay 10\.00 tUSD$/ }).click();
await buyer.p.getByRole('heading', { name: 'Your ticket' }).waitFor({ timeout: 120000 });
const tid = (await buyer.p.locator('section[aria-labelledby="bought"] .stub__big').first().innerText()).trim();
log('bought ticket', tid);

// 3) Buyer tries to scalp, then lists fairly (Sell opens a sheet from the ticket page).
await buyer.p.goto(BASE + '#/me/' + tid);
await buyer.p.getByRole('button', { name: 'Sell', exact: true }).click({ timeout: 60000 });
const sell = buyer.p.locator('dialog.sheet[open]');
await sell.locator('#sell-price').waitFor({ timeout: 30000 });
await buyer.p.waitForTimeout(2000);
await buyer.p.locator('#sell-price').fill('30');
await buyer.p.waitForTimeout(2500);
log('sell @30:', (await stampText(buyer.p, sell)).replace(/\n/g, ' '), '| list enabled?', await sell.getByRole('button', { name: /^List/ }).isEnabled());
await buyer.p.locator('#sell-price').fill('11');
await buyer.p.waitForTimeout(2500);
log('sell @11:', (await stampText(buyer.p, sell)).replace(/\n/g, ' '), '|', (await sell.locator('.receipt').innerText()).replace(/\n/g, ' '));
await sell.getByRole('button', { name: 'List for 11.00 tUSD' }).click();
await buyer.p.locator('section[aria-labelledby="listed"]').waitFor({ timeout: 120000 });
log('listed:', await buyer.p.locator('section[aria-labelledby="listed"] h3').first().innerText());

// 4) Organizer's friend (second wallet) buys it on the market, gasless.
const fan = await person();
log('fan', fan.account.address);
await faucet(fan.p);
await fan.p.goto(BASE + '#/market?test=1');
const card = fan.p.locator('article.ticket', { hasText: 'No. ' + tid });
await card.waitFor({ timeout: 60000 });
log('market card:', (await card.innerText()).replace(/\n/g, ' | '));
await card.getByRole('button', { name: 'Buy' }).click();
const dlg = fan.p.locator('dialog.sheet[open]');
await dlg.locator('.stamp--go').waitFor({ timeout: 30000 });
await dlg.getByRole('button', { name: 'Pay 11.00 tUSD' }).click();
await fan.p.getByText(/The ticket is yours|Ticket bought/).first().waitFor({ timeout: 120000 }).catch(async (e) => {
  log('dialog:', (await dlg.innerText().catch(() => '(none)')).replace(/\n/g, ' | '));
  throw e;
});
log('resale: the ticket is yours');

// 5) Verify page.
await fan.p.goto(BASE + '#/verify');
await fan.p.locator('.note--go, .note--stop').first().waitFor({ timeout: 60000 });
log('verify:', await fan.p.locator('.note').first().innerText());
for (const a of await fan.p.locator('article.panel').all()) log('  ', (await a.locator('h2').innerText()), '|', await a.locator('.fp b').innerText());
await buyer.p.goto(eventUrl);
await buyer.p.waitForTimeout(4000);
await browser.close();
log('done');
