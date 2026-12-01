import { useQuery } from '@tanstack/react-query';
import {
  chips,
  explorerAddress,
  TAPEOUT_BEACON_SLOT,
  TAPEOUT_FROZEN_IMPLEMENTATION,
  TapeOutBeaconAbi,
  TapeOutCircuitsAbi,
  TapeOutFactoryAbi,
} from '@fairpass/shared';
import { getAddress, keccak256, type Address, type Hex } from 'viem';
import { deployment, REPO_URL, STAND_IN } from '../env';
import { useLang, useT } from '../i18n';
import { fp, publicClient } from '../lib/client';
import { ChipGlyph, useChipName, type ChipKind } from '../components/Chip';
import { CopyButton } from '../components/Copy';
import { ICheck, IX } from '../components/Icons';
import { Spinner } from '../components/Spinner';
import { short } from '../lib/format';

/** "0x3f2a9c…b81d04": enough of a 64-character fingerprint to recognise it. */
const shortHash = (h: string) => `${h.slice(0, 10)}…${h.slice(-8)}`;

/** An address that wraps nowhere: short form, a link to the explorer, and a copy button. */
function Addr({ a }: { a: string }) {
  const t = useT();
  return (
    <span className="copyline" style={{ justifyContent: 'flex-end' }}>
      <a href={explorerAddress(a as Address)} target="_blank" rel="noreferrer noopener" className="num">
        {short(a)}
      </a>
      <CopyButton text={a} label={t('Copy the address', '复制地址')} />
    </span>
  );
}

const KINDS: ChipKind[] = ['sale', 'resale', 'escrow', 'door'];
const FN = {
  sale: ['SALE_CHIP_ID', 'SALE_CHIP_HASH'],
  resale: ['RESALE_CHIP_ID', 'RESALE_CHIP_HASH'],
  escrow: ['ESCROW_CHIP_ID', 'ESCROW_CHIP_HASH'],
  door: ['DOOR_CHIP_ID', 'DOOR_CHIP_HASH'],
} as const;

interface ChipReport {
  kind: ChipKind;
  id: bigint;
  pinned: Hex;
  live: Hex;
  gates: number;
  nIn: number;
  nOut: number;
  nState: number;
  netlist: Hex;
}

async function readChips(): Promise<{ processor: Address; list: ChipReport[] }> {
  const processor = await publicClient.readContract({ ...fp(), functionName: 'CHIPS' });
  const list = await Promise.all(
    KINDS.map(async (kind) => {
      const [idFn, hashFn] = FN[kind];
      const [id, pinned] = await Promise.all([
        publicClient.readContract({ ...fp(), functionName: idFn }),
        publicClient.readContract({ ...fp(), functionName: hashFn }),
      ]);
      const [info, netlist] = await Promise.all([
        publicClient.readContract({ address: processor, abi: TapeOutCircuitsAbi, functionName: 'circuitInfo', args: [id] }),
        publicClient.readContract({ address: processor, abi: TapeOutCircuitsAbi, functionName: 'netlist', args: [id] }),
      ]);
      return { kind, id, pinned, live: keccak256(netlist), nIn: info[0], nOut: info[1], nState: info[2], gates: info[3], netlist };
    }),
  );
  return { processor, list };
}

async function readEvaluator() {
  const processor = await publicClient.readContract({ ...fp(), functionName: 'CHIPS' });
  const slot = await publicClient.getStorageAt({ address: processor, slot: TAPEOUT_BEACON_SLOT });
  const beacon = getAddress(`0x${(slot ?? '0x').slice(-40).padStart(40, '0')}`);
  const [implementation, sealed] = await Promise.all([
    publicClient.readContract({ address: beacon, abi: TapeOutBeaconAbi, functionName: 'implementation' }),
    publicClient.readContract({ address: deployment.factory, abi: TapeOutFactoryAbi, functionName: 'isSealed' }).catch(() => null),
  ]);
  return { beacon, implementation, unchanged: implementation.toLowerCase() === TAPEOUT_FROZEN_IMPLEMENTATION.toLowerCase(), sealed };
}

function download(name: string, hex: Hex) {
  const bytes = new Uint8Array((hex.length - 2) / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function Verify() {
  const t = useT();
  const q = useQuery({ queryKey: ['verifyChips'], queryFn: readChips, staleTime: 60_000 });
  const ev = useQuery({ queryKey: ['evaluator'], queryFn: readEvaluator, staleTime: 60_000, enabled: !STAND_IN });
  const allMatch = q.data?.list.every((c) => c.live === c.pinned);
  return (
    <div className="wrap" style={{ maxWidth: 900 }}>
      <div className="page-head">
        <h1>{t('Don’t trust us. Verify the chips.', '别信我们，自己验证芯片。')}</h1>
        <p>
          {t(
            'Every FairPass rule runs in one of four public logic circuits on X Layer. FairPass pinned a fingerprint of each circuit when it was deployed and re-checks it on every single use. Below, this page reads both live from the chain and compares them.',
            'FairPass 的每条规则都在 X Layer 上四个公开逻辑电路之一中运行。部署时 FairPass 固定了每个电路的指纹，并在每次使用时重新校验。本页实时从链上读取二者并进行比对。',
          )}
        </p>
      </div>
      {q.isLoading && <div className="skeleton" />}
      {q.isError && <p className="note note--stop">{t('Could not read the chips from X Layer. Check your connection.', '无法从 X Layer 读取芯片，请检查网络。')}</p>}
      {q.data && (
        <>
          <p className={allMatch ? 'note note--go' : 'note note--stop'} role="status">
            {allMatch
              ? t('All four chips match their pinned fingerprints.', '四个芯片都与固定指纹一致。')
              : t('A chip does not match its fingerprint. FairPass refuses to run until it does.', '有芯片与指纹不一致。在一致之前，FairPass 会拒绝运行。')}
          </p>
          <div className="stack" style={{ marginTop: '1rem' }}>
            {q.data.list.map((c) => (
              <ChipCard key={c.kind} c={c} processor={q.data.processor} />
            ))}
          </div>
        </>
      )}
      <section className="panel stack" style={{ marginTop: '1.25rem' }} aria-labelledby="evaluator">
        <h2 id="evaluator">{STAND_IN ? t('The chip evaluator', '芯片求值器') : t('The TapeOut evaluator', 'TapeOut 求值器')}</h2>
        <p className="small muted">
          {STAND_IN
            ? t('Which code evaluates the chips on this network.', '在这个网络上由哪段代码执行芯片。')
            : t('The chips run on TapeOut’s shared processor. Watch here for upgrades to the code that evaluates them.', '芯片运行在 TapeOut 的共享处理器上。可在这里留意求值代码是否升级。')}
        </p>
        {STAND_IN ? (
          <p className="note note--warn">
            {t(
              'Testnet stand-in evaluator. On mainnet these chips run on TapeOut’s processor; parity is proven in contracts/test/Parity.t.sol (192/192 vectors identical).',
              '测试网替身求值器。在主网上，这些芯片运行在 TapeOut 的处理器上；一致性已在 contracts/test/Parity.t.sol 中证明（192/192 个向量完全一致）。',
            )}
          </p>
        ) : (
          <>
          {ev.isLoading && <Spinner />}
          {ev.isError && <p className="note">{t('Could not read the evaluator status.', '无法读取求值器状态。')}</p>}
          {ev.data && (
            <>
              <p className={ev.data.unchanged ? 'note note--go' : 'note note--warn'}>
                {ev.data.unchanged
                  ? t('Evaluator unchanged since the 22 Oct 2026 TapeOut freeze.', '求值器自 2026 年 10 月 22 日 TapeOut 冻结以来未变。')
                  : t('TapeOut changed its evaluator since the freeze; results may differ.', 'TapeOut 在冻结后更换了求值器，结果可能不同。')}
              </p>
              <dl className="kv kv--stack">
                <dt>{t('Current implementation', '当前实现')}</dt>
                <dd>
                  <Addr a={ev.data.implementation} />
                </dd>
                <dt>{t('At the freeze', '冻结时')}</dt>
                <dd>
                  <Addr a={TAPEOUT_FROZEN_IMPLEMENTATION} />
                </dd>
              </dl>
              {ev.data.sealed === false && (
                <p className="small">
                  {t(
                    'TapeOut can still upgrade its contracts. FairPass re-checks every chip’s netlist on each use and stops if one changes.',
                    'TapeOut 仍可以升级其合约。FairPass 每次使用都会重新校验每个芯片的网表，一旦变化就会停止。',
                  )}
                </p>
              )}
              {ev.data.sealed === true && <p className="small">{t('TapeOut has sealed its factory: its contracts can no longer be upgraded.', 'TapeOut 已封存工厂合约：其合约无法再升级。')}</p>}
            </>
          )}
          </>
        )}
      </section>
      <section className="panel stack" style={{ marginTop: '1.25rem' }} aria-labelledby="core">
        <h2 id="core">{t('The FairPass contract', 'FairPass 合约')}</h2>
        <p className="small">
          {t('No owner, no upgrade path, no admin function that can move escrowed money. Its only treasury power is collecting the 1% fees it has already earned.', '没有所有者、不可升级，也没有任何能挪动托管资金的管理函数。金库唯一的权力是领取已经赚到的 1% 手续费。')}
        </p>
        <span className="copyline small">
          <a className="mono-addr" href={explorerAddress(deployment.fairpass)} target="_blank" rel="noreferrer noopener">
            {deployment.fairpass}
          </a>
          <CopyButton text={deployment.fairpass} label={t('Copy the contract address', '复制合约地址')} />
        </span>
      </section>
    </div>
  );
}

function ChipCard({ c, processor }: { c: ChipReport; processor: Address }) {
  const t = useT();
  const { lang } = useLang();
  const name = useChipName()(c.kind);
  const meta = chips[c.kind];
  const ok = c.live === c.pinned;
  return (
    <article className={ok ? 'panel stack' : 'panel stack mismatch'} aria-labelledby={`chip-${c.kind}`}>
      <h2 id={`chip-${c.kind}`} className="row" style={{ fontSize: 'var(--fs-xl)' }}>
        <ChipGlyph className="chipglyph-lg" /> {name} #{c.id.toString()}
      </h2>
      <p className="small">{lang === 'zh' ? zhSummary[c.kind] : meta.summary}</p>
      <div className={ok ? 'fp' : 'fp fp--bad'}>
        {ok ? <ICheck /> : <IX />}
        <div>
          <b>{ok ? t('Fingerprint matches', '指纹一致') : t('Fingerprint does not match', '指纹不一致')}</b>
          <span className="small">
            {ok
              ? t('The circuit read live from X Layer is exactly the one FairPass pinned:', '实时从 X Layer 读取的电路，正是 FairPass 固定的那一个：')
              : t('The circuit on X Layer differs from the one FairPass pinned, so FairPass refuses to use it.', 'X Layer 上的电路与 FairPass 固定的不同，FairPass 会拒绝使用它。')}
          </span>{' '}
          <code className="num">{shortHash(c.pinned)}</code>
        </div>
      </div>
      <details>
        <summary className="disclose small">{t('Compare the full fingerprints', '对比完整指纹')}</summary>
        <div className="verify-hash">
          <span>{t('Pinned in FairPass', 'FairPass 中固定的指纹')}</span>
          <code>{c.pinned}</code>
          <span>{t('keccak256 of the netlist, read live', '实时读取的网表 keccak256')}</span>
          <code>{c.live}</code>
        </div>
      </details>
      <dl className="kv kv--stack">
        <dt>{t('Processor', '处理器')}</dt>
        <dd>
          <Addr a={processor} />
        </dd>
        <dt>{t('Circuit id', '电路编号')}</dt>
        <dd>{c.id.toString()}</dd>
        <dt>{t('Logic gates', '逻辑门')}</dt>
        <dd>{c.gates.toLocaleString()}</dd>
        <dt>{t('Inputs / outputs / state bits', '输入 / 输出 / 状态位')}</dt>
        <dd>
          {c.nIn} / {c.nOut} / {c.nState}
        </dd>
      </dl>
      <div className="row">
        <button className="btn btn--sm" onClick={() => download(`fairpass-${c.kind}-chip-${c.id}.netlist`, c.netlist)}>
          {t(`Download the netlist (${((c.netlist.length - 2) / 2).toLocaleString()} bytes)`, `下载网表（${((c.netlist.length - 2) / 2).toLocaleString()} 字节）`)}
        </button>
        {REPO_URL ? (
          <a className="small" href={`${REPO_URL}/blob/main/circuits/src/chips/${c.kind}.ts`} target="_blank" rel="noreferrer noopener">
            {t('Circuit source', '电路源码')}
          </a>
        ) : (
          <span className="xs muted">{t('Source:', '源码：')} circuits/src/chips/{c.kind}.ts</span>
        )}
      </div>
    </article>
  );
}

const zhSummary: Record<ChipKind, string> = {
  sale: '只在售票期内售票，绝不超过总票数，也绝不超过每个钱包的上限。活动取消后停止售票。',
  resale: '转售价格不能超过主办方锁定的上限。已使用的票、已取消的活动、超过截止时间的转售一律拒绝。',
  escrow: '票款一直锁定到活动结束并过了托管期。只有足够多的持票人真正入场，主办方才拿到全款；否则只拿到已入场票的钱，其余未使用的票都可以退款。取消一定退款，大幅延期会在新日期前开放退款。',
  door: '每张票只能在开门时间内入场一次，已取消的活动不能入场。“已使用”标记存储在芯片状态中，永远无法清除。',
};
