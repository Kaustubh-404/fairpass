// Lists demo venues through createSlots: a sample cinema showing made-up films (labelled "Sample"),
// and optionally a demo restaurant and court. Everything it creates is an ordinary FairPass slot.
//   ORGANIZER_KEY=0x… DEPLOYMENT=1952 RPC_URL=https://testrpc.xlayer.tech node src/seed-venues.ts [--movies-only] [--dry]
// The key is read from the environment only and never printed.
import { createPublicClient, createWalletClient, http, parseEventLogs, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  FairPassAbi,
  chainFor,
  diningTemplate,
  getDeployment,
  movieTemplate,
  playTemplate,
  setActiveDeployment,
  slotBatches,
  slotMetadata,
  slotParams,
  slotStarts,
  tokensFor,
  type FilmInfo,
  type SlotTemplate,
  type VenueInfo,
  type VenueKind,
} from '@fairpass/shared';

const key = process.env.ORGANIZER_KEY as Hex | undefined;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('Set ORGANIZER_KEY (0x + 64 hex) in the environment.');
const dep = getDeployment(process.env.DEPLOYMENT ?? 'local');
setActiveDeployment(dep);
const rpc = process.env.RPC_URL ?? (dep.chainId === 1952 ? 'https://testrpc.xlayer.tech' : 'http://127.0.0.1:8545');
const chain = chainFor(dep, rpc);
const account = privateKeyToAccount(key);
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ chain, account, transport: http(rpc) });
const token = tokensFor(dep)[0];
const dry = process.argv.includes('--dry');
const moviesOnly = process.argv.includes('--movies-only');
const DAYS = Number(process.env.DAYS ?? 3);
const CITY = process.env.CITY ?? 'Bengaluru';
const units = (whole: number) => BigInt(Math.round(whole * 100)) * 10_000n;

async function list(kind: VenueKind, tpl: SlotTemplate, times: string[], title: string, place: VenueInfo, film?: FilmInfo) {
  const now = Number((await pub.getBlock()).timestamp);
  const midnight = new Date(now * 1000);
  midnight.setHours(0, 0, 0, 0);
  const saleStart = now - 60;
  const starts = slotStarts(Math.floor(midnight.getTime() / 1000), DAYS, times, now + tpl.saleCloses + 20 * 60);
  const cancellable = starts.filter((s) => !tpl.cancelBefore || s - tpl.cancelBefore > saleStart);
  const fixed = starts.filter((s) => !cancellable.includes(s));
  const metadata = slotMetadata({ kind, place, city: CITY, film, lang: 'en' });
  const ids: bigint[] = [];
  for (const b of [...slotBatches(fixed), ...slotBatches(cancellable)]) {
    const p = slotParams(tpl, token.address, b.start, saleStart);
    if (dry) {
      await pub.simulateContract({ account, address: dep.fairpass, abi: FairPassAbi, functionName: 'createSlots', args: [p, b.offsets, title, metadata] });
      continue;
    }
    const hash = await wallet.writeContract({ address: dep.fairpass, abi: FairPassAbi, functionName: 'createSlots', args: [p, b.offsets, title, metadata] });
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error(`createSlots reverted: ${hash}`);
    ids.push(...parseEventLogs({ abi: FairPassAbi, logs: rc.logs, eventName: 'EventCreated' }).map((l) => l.args.eventId));
  }
  console.log(`${dry ? '[dry] ' : ''}${kind.padEnd(6)} ${title}: ${starts.length} slots${ids.length ? ` (events ${ids[0]}–${ids[ids.length - 1]})` : ''}`);
}

const cinema: VenueInfo = { id: 'sample-cinema', name: 'Sample Cinema', area: 'Screen 1', tags: ['2D', 'Dolby'], about: 'A demo screen for FairPass. The films are made up; the tickets and rules are real.' };
const films: FilmInfo[] = [
  { id: 'copper-lanterns', title: 'Copper Lanterns', lang: 'Hindi', cert: 'UA', mins: 132, genre: 'Drama', format: '2D', sample: true },
  { id: 'orbit-of-small-things', title: 'Orbit of Small Things', lang: 'English', cert: 'U', mins: 104, genre: 'Animation', format: '2D', sample: true },
  { id: 'glasshouse-monsoon', title: 'Glasshouse Monsoon', lang: 'Tamil', cert: 'UA', mins: 141, genre: 'Thriller', format: '2D', sample: true },
];

console.log(`Seeding ${dep.chainId} (${dep.fairpass}) as ${account.address}, paid in ${token.symbol}`);
const screenTimes = [['13:00', '19:30'], ['16:15', '22:00'], ['10:30', '18:45']];
for (const [i, f] of films.entries()) {
  await list('movie', movieTemplate({ price: units(4 + i), seats: 40, mins: f.mins, cancelHours: 2 }), screenTimes[i], f.title, cinema, f);
}
if (!moviesOnly) {
  await list(
    'dining',
    diningTemplate({ deposit: units(2), tables: 4, cancelHours: 24, lateMins: 15 }),
    ['19:00', '20:00', '21:00'],
    'Juniper Table · Table',
    { id: 'juniper-table', name: 'Juniper Table', area: 'Indiranagar', tags: ['South Indian', 'Coastal'], costForTwo: 30, depositOffBill: true, about: 'A demo restaurant for FairPass.' },
  );
  await list(
    'play',
    playTemplate({ price: units(6), courts: 2, mins: 60, cancelHours: 24 }),
    ['07:00', '08:00', '18:00', '19:00', '20:00'],
    'Rally Point · Badminton',
    { id: 'rally-point', name: 'Rally Point', area: 'HSR Layout', tags: ['Badminton', 'Pickleball'], about: 'Demo courts for FairPass.' },
  );
}
console.log('done');
