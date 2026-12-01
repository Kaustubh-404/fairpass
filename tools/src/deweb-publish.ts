// Publishes a static build (app/dist) as a DeWEB site on X Layer: files are stored in TapeOut's
// SiteRegistry under a circuit's ERC-6551 container and served by TapeKit at
// https://<id>-2-<cpu>.tapekit.org (tape://<id>.2.<cpu>.tape).
//
//   DEWEB_KEY=0x... node tools/src/deweb-publish.ts --circuits 0x.. --id 12 [--dir app/dist]
//       [--open] [--bind] [--prune] [--dry-run] [--yes] [--rpc https://rpc.xlayer.tech]
//
// DEWEB_KEY must be the circuit holder or the container's current operator.
// Uploads only what changed (by SHA-256), resumes interrupted uploads from chain state, uploads
// assets before HTML and index.html last, and verifies every file afterwards.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  http,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { xLayer, xLayerFork } from '@fairpass/shared';

const OPENER: Address = '0x536add8f30f03b69f6fbf29d425a816a0dc50106';
const REGISTRY: Address = '0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6';
const BINDING: Address = '0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9';
const FACTORY: Address = '0x1f09DAeFA827f02CBb40967cc91b259763760761';
const CHUNK = 24_000;
const MAX_FILE = 8_400_000;
const AREA = 2; // X Layer

const registryAbi = parseAbi([
  'function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)',
  'function appendChunk(address container, string path, uint256 expectIndex, bytes data)',
  'function removeFile(address container, string path)',
  'function setFallback(address container, string path)',
  'function fileInfo(address container, string path) view returns (uint32 size, string contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount)',
  'function readRange(address container, string path, uint256 offset, uint256 len) view returns (bytes)',
  'function pathCount(address container) view returns (uint256)',
  'function pathsRange(address container, uint256 from, uint256 n) view returns (string[])',
  'function fallbackPath(address container) view returns (string)',
  'function operatorOf(address container) view returns (address)',
  'function operatorUntil(address container) view returns (uint40)',
]);
const openerAbi = parseAbi([
  'function accountOf(address circuits, uint256 tokenId) view returns (address)',
  'function isOpened(address circuits, uint256 tokenId) view returns (bool)',
  'function open(address circuits, uint256 tokenId) payable returns (address)',
  'function FEE() view returns (uint256)',
]);
const bindingAbi = parseAbi([
  'function monthlyFee() view returns (uint256)',
  'function bind(string name, address container, uint256 months) payable',
  'function isContainerLive(address container) view returns (bool)',
]);
const ercAbi = parseAbi(['function ownerOf(uint256) view returns (address)']);
const factoryAbi = parseAbi(['function cpuCount() view returns (uint256)', 'function cpus(uint256) view returns (address)']);

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
  ttf: 'font/ttf', wasm: 'application/wasm',
};

interface LocalFile {
  path: string;
  bytes: Buffer;
  sha: Hex;
  contentType: string;
  chunks: number;
}

function args() {
  const a = process.argv.slice(2);
  const get = (k: string) => {
    const i = a.indexOf(k);
    return i >= 0 ? a[i + 1] : undefined;
  };
  const has = (k: string) => a.includes(k);
  const circuits = get('--circuits');
  const id = get('--id');
  if (!circuits || !id) throw new Error('Usage: --circuits <processor circuits address> --id <circuit id> [--dir app/dist] [--open] [--bind] [--prune] [--dry-run] [--yes]');
  return {
    circuits: circuits as Address,
    id: BigInt(id),
    dir: get('--dir') ?? 'app/dist',
    rpc: get('--rpc') ?? process.env.RPC_URL ?? 'https://rpc.xlayer.tech',
    open: has('--open'),
    bind: has('--bind'),
    prune: has('--prune'),
    dryRun: has('--dry-run'),
    yes: has('--yes'),
  };
}

async function walk(dir: string, root: string, out: string[] = []): Promise<string[]> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) await walk(full, root, out);
    else if (e.isFile()) out.push(relative(root, full).split(sep).join('/'));
  }
  return out;
}

async function loadLocal(dir: string): Promise<LocalFile[]> {
  const files: LocalFile[] = [];
  for (const raw of (await walk(dir, dir)).sort()) {
    if (raw.endsWith('.map') || raw.split('/').some((s) => s.startsWith('.'))) continue;
    const path = raw.normalize('NFC');
    if (/[?#%\\]|(^|\/)\.\.?(\/|$)/.test(path)) throw new Error(`Path not allowed on DeWEB: ${path}`);
    if (path === 'sw.js' || path.startsWith('.tape/')) throw new Error(`Reserved DeWEB path: ${path}`);
    const bytes = await readFile(join(dir, raw));
    if (bytes.length > MAX_FILE) throw new Error(`${path} is larger than ${MAX_FILE} bytes`);
    const ext = path.split('.').pop()!.toLowerCase();
    files.push({
      path,
      bytes,
      sha: `0x${createHash('sha256').update(bytes).digest('hex')}`,
      contentType: TYPES[ext] ?? 'application/octet-stream',
      chunks: Math.max(1, Math.ceil(bytes.length / CHUNK)),
    });
  }
  if (!files.some((f) => f.path === 'index.html')) throw new Error('No index.html in the build');
  // Assets first, HTML after, index.html last: the live site never points at a missing file.
  const rank = (f: LocalFile) => (f.path === 'index.html' ? 2 : f.contentType.startsWith('text/html') ? 1 : 0);
  return files.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
}

async function main() {
  const o = args();
  const key = process.env.DEWEB_KEY as Hex | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('Set DEWEB_KEY (holder or operator private key)');
  const local = /127\.0\.0\.1|localhost/.test(o.rpc);
  const chain = local ? xLayerFork(o.rpc) : xLayer;
  const account = privateKeyToAccount(key);
  const pub = createPublicClient({ chain, transport: http(o.rpc) });
  const wallet = createWalletClient({ chain, account, transport: http(o.rpc) });

  const container = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: 'accountOf', args: [o.circuits, o.id] });
  const opened = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: 'isOpened', args: [o.circuits, o.id] });
  const holder = await pub.readContract({ address: o.circuits, abi: ercAbi, functionName: 'ownerOf', args: [o.id] });
  const cpu = await findCpuNumber(pub, o.circuits);
  const name = `${o.id}.${AREA}.${cpu}.tape`;
  console.log(`site      ${name}  →  https://${o.id}-${AREA}-${cpu}.tapekit.org`);
  console.log(`container ${container} (${opened ? 'open' : 'not opened'}), holder ${holder}, signer ${account.address}`);

  if (!opened) {
    if (!o.open) throw new Error('Container is not opened. Re-run with --open (costs the opener FEE, paid by the holder).');
    if (holder.toLowerCase() !== account.address.toLowerCase()) throw new Error('Only the circuit holder should open the container.');
    const fee = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: 'FEE' });
    await confirm(o, `Open container for ${formatEther(fee)} OKB?`);
    if (!o.dryRun) await send(pub, wallet, { address: OPENER, abi: openerAbi, functionName: 'open', args: [o.circuits, o.id], value: fee }, 'open container');
  } else if (holder.toLowerCase() !== account.address.toLowerCase()) {
    const [op, until] = await Promise.all([
      pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'operatorOf', args: [container] }),
      pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'operatorUntil', args: [container] }),
    ]);
    if (op.toLowerCase() !== account.address.toLowerCase() || Number(until) < Date.now() / 1000) {
      throw new Error('Signer is neither the holder nor an active operator of this container.');
    }
  }

  // Plan.
  const files = await loadLocal(o.dir);
  type Up = { f: LocalFile; from: number };
  const uploads: Up[] = [];
  let bytesToSend = 0;
  for (const f of files) {
    const info = opened
      ? await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'fileInfo', args: [container, f.path] }).catch(() => null)
      : null;
    if (info && info[2].toLowerCase() === f.sha && Number(info[0]) === f.bytes.length && Number(info[4]) === f.chunks && info[1] === f.contentType) continue;
    let from = 0;
    if (info && info[2].toLowerCase() === f.sha && Number(info[4]) > 0 && Number(info[4]) < f.chunks) {
      const have = Number(info[4]);
      const onChain = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'readRange', args: [container, f.path, 0n, BigInt(have * CHUNK)] });
      if (onChain.toLowerCase() === toHex(f.bytes.subarray(0, have * CHUNK)).toLowerCase()) from = have;
    }
    uploads.push({ f, from });
    bytesToSend += f.bytes.length - from * CHUNK;
  }
  let removes: string[] = [];
  if (o.prune && opened) {
    const n = Number(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'pathCount', args: [container] }));
    const onchain = n ? await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'pathsRange', args: [container, 0n, BigInt(n)] }) : [];
    const keep = new Set(files.map((f) => f.path));
    removes = onchain.filter((p) => !keep.has(p));
  }
  const gasPrice = await pub.getGasPrice();
  const estGas = BigInt(uploads.reduce((g, u) => g + (u.f.chunks - u.from) * 120_000, 0) + bytesToSend * 222 + removes.length * 80_000);
  console.log(`plan      ${uploads.length} of ${files.length} files to upload (${(bytesToSend / 1024).toFixed(1)} KB), ${removes.length} to remove`);
  console.log(`estimate  ~${(Number(estGas) / 1e6).toFixed(1)}M gas ≈ ${formatEther(estGas * gasPrice)} OKB at ${Number(gasPrice) / 1e9} gwei`);
  if (o.dryRun) return;
  if (uploads.length || removes.length) await confirm(o, 'Publish?');

  for (const { f, from } of uploads) {
    for (let i = from; i < f.chunks; i++) {
      const data = toHex(f.bytes.subarray(i * CHUNK, (i + 1) * CHUNK));
      const label = `${f.path} ${i + 1}/${f.chunks}`;
      if (i === 0) {
        await send(pub, wallet, { address: REGISTRY, abi: registryAbi, functionName: 'putFile', args: [container, f.path, f.contentType, f.sha, data] }, label);
      } else {
        await send(pub, wallet, { address: REGISTRY, abi: registryAbi, functionName: 'appendChunk', args: [container, f.path, BigInt(i), data] }, label);
      }
    }
  }
  const fallback = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'fallbackPath', args: [container] }).catch(() => '');
  if (fallback !== 'index.html') {
    await send(pub, wallet, { address: REGISTRY, abi: registryAbi, functionName: 'setFallback', args: [container, 'index.html'] }, 'setFallback index.html');
  }
  for (const p of removes) {
    await send(pub, wallet, { address: REGISTRY, abi: registryAbi, functionName: 'removeFile', args: [container, p] }, `remove ${p}`);
  }

  // Verify every file against its SHA-256.
  let bad = 0;
  for (const f of files) {
    const info = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'fileInfo', args: [container, f.path] });
    const ok = info[2].toLowerCase() === f.sha && Number(info[0]) === f.bytes.length && Number(info[4]) === f.chunks;
    if (!ok) {
      bad++;
      console.error(`MISMATCH ${f.path}`);
    }
  }
  console.log(bad ? `verify    ${bad} file(s) do not match` : `verify    all ${files.length} files match their SHA-256`);

  if (o.bind) {
    const live = await pub.readContract({ address: BINDING, abi: bindingAbi, functionName: 'isContainerLive', args: [container] });
    if (!live) {
      const fee = await pub.readContract({ address: BINDING, abi: bindingAbi, functionName: 'monthlyFee' });
      await confirm(o, `Bind ${name} for 12 months at ${formatEther(fee * 12n)} OKB?`);
      await send(pub, wallet, { address: BINDING, abi: bindingAbi, functionName: 'bind', args: [name, container, 12n], value: fee * 12n }, `bind ${name}`);
    } else {
      console.log(`name      ${name} is live`);
    }
  }
  if (bad) process.exit(1);
}

async function findCpuNumber(pub: ReturnType<typeof createPublicClient>, circuits: Address): Promise<number> {
  const n = Number(await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'cpuCount' }));
  for (let hi = n - 1; hi >= 0; hi -= 25) {
    const ids = Array.from({ length: Math.min(25, hi + 1) }, (_, k) => hi - k);
    const addrs = await Promise.all(ids.map((i) => pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'cpus', args: [BigInt(i)] })));
    const k = addrs.findIndex((a) => a.toLowerCase() === circuits.toLowerCase());
    if (k >= 0) return ids[k];
  }
  throw new Error(`${circuits} is not a registered TapeOut processor`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function send(pub: any, wallet: any, call: any, label: string) {
  const hash: Hex = await wallet.writeContract({ ...call, chain: wallet.chain, account: wallet.account });
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label}: reverted (${hash})`);
  console.log(`  ✓ ${label}  ${hash}  ${r.gasUsed} gas`);
}

async function confirm(o: { yes: boolean; dryRun: boolean }, q: string) {
  if (o.yes || o.dryRun) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(`${q} [y/N] `);
  rl.close();
  if (!/^y(es)?$/i.test(a.trim())) throw new Error('Cancelled');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
