import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ATTEND_OPTIONS, formatAmount, postponeEffect, requiredCheckIns } from '@fairpass/shared';
import { parseAbiItem, type Address } from 'viem';
import { deployment } from '../env';
import { useLang, useT } from '../i18n';
import { cancelEvent, postpone, previewPayout, releasePayout, setStaff, updateMetadata } from '../lib/actions';
import { fp, publicClient } from '../lib/client';
import { useEvent, useNow, type EventData } from '../lib/data';
import { fmtDateTime, fromLocalInput, isAddress40, relTime, sameAddr, short, toLocalInput } from '../lib/format';
import { href, idParam } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, ModeNote, TxLink, useMode, useRun, Working } from '../components/Flow';
import { CopyButton } from '../components/Copy';
import { IBack, IQr } from '../components/Icons';
import { QR } from '../components/QR';
import { Scanner } from '../components/Scanner';
import { Stamp } from '../components/Stamp';

export default function OrgEvent({ id }: { id?: string }) {
  const t = useT();
  const eventId = idParam(id);
  const q = useEvent(eventId);
  const { address } = useWallet();
  const now = useNow();
  if (!eventId || q.isError)
    return (
      <div className="wrap page-head">
        <h1>{t('Event not found', '找不到活动')}</h1>
      </div>
    );
  if (!q.data)
    return (
      <div className="wrap page-head">
        <div className="skeleton" />
      </div>
    );
  const ev = q.data;
  const mine = sameAddr(address, ev.rules.organizer);
  // Before the event is over, door devices matter more than a payout that cannot happen yet.
  const beforeEnd = !ev.status.cancelled && now <= ev.schedule.end;
  return (
    <div className="wrap" style={{ maxWidth: 860 }}>
      <div className="page-head">
        {mine ? (
          <a className="backlink" href={href('/org')}>
            <IBack />
            <span>{t('Your events', '你的活动')}</span>
          </a>
        ) : (
          <a className="backlink" href={href(`/e/${ev.id}`)}>
            <IBack />
            <span>{t('Event page', '活动页面')}</span>
          </a>
        )}
        <h1 style={{ marginTop: '0.25rem' }}>{ev.title}</h1>
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <a className="btn btn--sm" href={href(`/e/${ev.id}`)}>
            {t('Event page', '活动页面')}
          </a>
          <a className="btn btn--sm btn--ink" href={href(`/scan/${ev.id}`)}>
            {t('Open the door scanner', '打开检票')}
          </a>
        </div>
      </div>
      {!mine && <p className="note">{t('Only the organizer’s wallet can manage this event. You can still trigger the payout below; it always goes to the organizer.', '只有主办方钱包可以管理此活动。你仍可在下方触发结算，钱永远只会付给主办方。')}</p>}
      <div className="stack" style={{ ['--gap' as string]: '1.25rem', marginTop: '1rem' }}>
        <Numbers ev={ev} />
        {mine && beforeEnd && <Staff ev={ev} />}
        {!ev.free && <Payout ev={ev} />}
        {mine && !beforeEnd && <Staff ev={ev} />}
        {mine && !ev.status.cancelled && <Postpone ev={ev} />}
        {mine && <EditDetails ev={ev} />}
        {mine && !ev.status.cancelled && !ev.status.paidOut && !ev.status.partialPaid && <Cancel ev={ev} />}
      </div>
    </div>
  );
}

function Numbers({ ev }: { ev: EventData }) {
  const t = useT();
  const s = ev.status;
  const need = requiredCheckIns(s.sold, ev.rules.attendCode);
  const att = ATTEND_OPTIONS.find((o) => o.code === ev.rules.attendCode);
  return (
    <section aria-label={t('Numbers', '数据')}>
      <div className="statrow">
        <div>
          <b>
            {s.sold}/{ev.rules.capacity}
          </b>
          <span>{t('tickets out', '已发出')}</span>
        </div>
        <div>
          <b>{s.checkedIn}</b>
          <span>
            {ev.rules.attendCode && need > 0 && att
              ? t(`checked in · full payout needs ${need} (${att.shareBps / 100}% of tickets out)`, `已入场 · 全额结算需 ${need} 人（已发出票的 ${att.shareBps / 100}%）`)
              : t('checked in', '已入场')}
          </span>
        </div>
        <div>
          <b>{ev.free ? '–' : formatAmount(s.escrow)}</b>
          <span>{ev.free ? t('free event', '免费活动') : t(`${ev.symbol} in escrow`, `${ev.symbol} 托管中`)}</span>
        </div>
        <div>
          <b>{s.refunded}</b>
          <span>{t('refunded', '已退款')}</span>
        </div>
      </div>
    </section>
  );
}

function Payout({ ev }: { ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const { address, ctx } = useWallet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const isOrganizer = sameAddr(address, ev.rules.organizer);
  const now = useNow();
  const [elsewhere, setElsewhere] = useState(false);
  const [to, setTo] = useState('');
  const toValid = isAddress40(to) && !sameAddr(to, ev.rules.organizer);
  const custom = isOrganizer && elsewhere;
  const q = useQuery({ queryKey: ['previewPayout', ev.id.toString()], queryFn: () => previewPayout(ev.id) });
  const [release, partial] = q.data ?? [false, false];
  const amount = release ? ev.status.escrow : partial ? ev.status.usedValue : 0n;
  const fee = (amount * 100n) / 10_000n;
  const releaseAt = ev.schedule.end + ev.rules.holdSecs;
  return (
    <section className="panel stack" aria-labelledby="payout">
      <h2 id="payout">{t('Payout', '结算')}</h2>
      {ev.status.paidOut ? (
        <p className="note note--go">{t('Paid out. The escrow for this event is settled.', '已结算，此活动的托管已完成。')}</p>
      ) : ev.status.cancelled ? (
        <p className="note">{t('Cancelled events never pay out: the money stays for refunds.', '已取消的活动不会结算：钱留作退款。')}</p>
      ) : (
        <>
          <Stamp
            state={q.data === undefined ? 'checking' : release || partial ? 'allowed' : 'blocked'}
            allowed={release ? t('Payout ready · in full', '可以结算 · 全额') : t('Payout ready · used tickets only', '可以结算 · 仅已入场的票')}
            blocked={now < releaseAt ? t(`Pays out ${relTime(releaseAt, now, lang)}`, `${relTime(releaseAt, now, lang)}结算`) : t('Not payable', '不可结算')}
            blockedTone="calm"
            checking={t('Checking…', '正在检查…')}
            seal="escrow"
            note={
              !release && !partial
                ? now < releaseAt
                  ? fmtDateTime(releaseAt, lang)
                  : undefined
                : partial
                  ? t('Too few tickets were used, so only used tickets are paid. Everyone else can refund.', '入场人数不足，只结算已入场的票，其余持票人可退款。')
                  : undefined
            }
          />
          {q.data !== undefined && !release && !partial && now < releaseAt && (
            <p className="small muted">
              {t(
                'Ticket money waits in escrow until the show is over and the hold period has passed. Then anyone can release it, and it always goes to the organizer.',
                '票款一直托管到演出结束并过了托管期。之后任何人都可以触发结算，钱永远只付给主办方。',
              )}
            </p>
          )}
          {(release || partial) && (
            <>
              <div className="receipt">
                <div>
                  <span>{t('Released from escrow', '从托管释放')}</span>
                  <span>
                    {formatAmount(amount)} {ev.symbol}
                  </span>
                </div>
                <div className="muted">
                  <span>{t('FairPass fee (1%)', 'FairPass 手续费（1%）')}</span>
                  <span>
                    −{formatAmount(fee)} {ev.symbol}
                  </span>
                </div>
                <div className="total">
                  <span>{custom && toValid ? t(`Paid to ${short(to)}`, `支付给 ${short(to)}`) : t('Organizer receives', '主办方收到')}</span>
                  <span>
                    {formatAmount(amount - fee)} {ev.symbol}
                  </span>
                </div>
              </div>
              {isOrganizer && (
                <div className="stack" style={{ ['--gap' as string]: '0.5rem' }}>
                  <label className="check">
                    <input type="checkbox" checked={elsewhere} onChange={(e) => setElsewhere(e.target.checked)} />
                    <span>{t('Send the payout to a different address', '把结算款发到另一个地址')}</span>
                  </label>
                  {elsewhere && (
                    <div className="field">
                      <label htmlFor="payout-to">{t('Recipient address', '收款地址')}</label>
                      <input id="payout-to" className="input num" placeholder="0x…" spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off" value={to} onChange={(e) => setTo(e.target.value.trim())} aria-invalid={to.length > 0 && !toValid} />
                      <span className="hint">
                        {t('Only you, the organizer, can redirect it, and it needs your own wallet (a tiny bit of OKB gas).', '只有你（主办方）可以更改收款地址，且需用你自己的钱包发送（极少量 OKB gas）。')}
                      </span>
                    </div>
                  )}
                </div>
              )}
              <button
                className="btn btn--primary btn--block"
                disabled={run.busy || amount === 0n || (custom && !toValid)}
                onClick={() =>
                  run.run(
                    async () => {
                      const [r, p] = await previewPayout(ev.id);
                      if (!r && !p) throw new Error(t('The payout is not ready yet.', '还不能结算。'));
                      if (custom) return releasePayout(await ctx(), ev.id, 'direct', to as Address);
                      return releasePayout(mode === 'direct' ? await ctx() : null, ev.id, mode);
                    },
                    { toast: t('Payout released', '已结算'), tx: (r) => r.txHash },
                  )
                }
              >
                {t('Release payout', '释放结算')}
              </button>
              {run.busy && <Working />}
              <ErrorNote text={run.error} />
              <TxLink hash={run.tx} />
              {!custom && (
                <ModeNote mode={mode} setMode={setMode} available={ok} gaslessWhat={t('Anyone can trigger this, gas-free. The money only ever goes to the organizer.', '任何人都可以免 gas 触发，钱只会付给主办方。')} />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ door devices

const remembered = (id: bigint) => `fairpass:staffseen:${deployment.fairpass}:${id}`;
function loadSeen(id: bigint): string[] {
  try {
    return JSON.parse(localStorage.getItem(remembered(id)) ?? '[]');
  } catch {
    return [];
  }
}
function remember(id: bigint, a: string) {
  try {
    const l = new Set(loadSeen(id).map((x) => x.toLowerCase()));
    l.add(a.toLowerCase());
    localStorage.setItem(remembered(id), JSON.stringify([...l]));
  } catch {
    /* ignore */
  }
}

function Staff({ ev }: { ev: EventData }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  const [addr, setAddr] = useState('');
  const [scan, setScan] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const scannerUrl = `${location.origin}${location.pathname}${href(`/scan/${ev.id}`)}`;
  const devices = useQuery({
    queryKey: ['staff', ev.id.toString()],
    queryFn: async () => {
      const set = new Set<string>(loadSeen(ev.id));
      try {
        const logs = await publicClient.getLogs({
          address: deployment.fairpass,
          event: parseAbiItem('event StaffSet(uint256 indexed eventId, address indexed staff, bool allowed)'),
          args: { eventId: ev.id },
          fromBlock: BigInt(deployment.block),
        });
        logs.forEach((l) => l.args.staff && set.add(l.args.staff.toLowerCase()));
      } catch {
        /* public RPCs may refuse wide log ranges: fall back to devices added from this browser */
      }
      const list = [...set] as Address[];
      const flags = await Promise.all(list.map((a) => publicClient.readContract({ ...fp(), functionName: 'isStaff', args: [ev.id, a] })));
      return list.map((a, i) => ({ address: a, allowed: flags[i] })).filter((x) => x.allowed);
    },
  });
  const valid = isAddress40(addr);
  const change = (a: Address, allowed: boolean) =>
    run.run(
      async () => {
        const r = await setStaff(await ctx(), ev.id, a, allowed);
        if (allowed) remember(ev.id, a);
        setAddr('');
        return r;
      },
      { toast: allowed ? t('Device added', '已添加设备') : t('Device removed', '已移除设备'), tx: (r) => r.hash },
    );
  return (
    <section className="panel stack" aria-labelledby="staff">
      <div>
        <h2 id="staff">{t('Door devices', '检票设备')}</h2>
        <p className="small muted">
          {t(
            'Send the scanner link to each staff phone. Opened there, it shows that phone’s device code: add it here once (a tiny bit of OKB gas). On your own phone, open the scanner with this wallet connected and tap Authorize this phone.',
            '把检票链接发到每台检票手机上。打开后会显示这台手机的设备码：在这里添加一次即可（极少量 OKB gas）。在你自己的手机上，连接这个钱包打开检票页面，点“授权这台手机”。',
          )}
        </p>
      </div>
      <div className="stack" style={{ ['--gap' as string]: '0.5rem' }}>
        <p className="small">
          <b>{t('Scanner link', '检票链接')}</b>
          <br />
          <span className="mono-addr">{scannerUrl}</span>
        </p>
        <div className="row">
          <CopyButton text={scannerUrl} label={t('Copy scanner link', '复制检票链接')} className="btn btn--sm">
            {t('Copy scanner link', '复制检票链接')}
          </CopyButton>
          <button className="btn btn--sm" type="button" aria-expanded={showQr} onClick={() => setShowQr((v) => !v)}>
            <IQr width={18} height={18} /> {showQr ? t('Hide QR code', '隐藏二维码') : t('Show as QR code', '显示二维码')}
          </button>
        </div>
        {showQr && (
          <div style={{ maxWidth: 240 }}>
            <QR value={scannerUrl} label={t('QR code of the door scanner link', '检票链接二维码')} />
            <p className="xs muted" style={{ marginTop: '0.4rem' }}>
              {t('Scan it with the staff phone’s camera.', '用检票手机的相机扫描。')}
            </p>
          </div>
        )}
      </div>
      {devices.data?.length ? (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, ['--gap' as string]: '0.5rem' }}>
          {devices.data.map((d) => (
            <li key={d.address} className="spread note">
              <span className="num">{short(d.address)}</span>
              <button className="btn btn--sm" disabled={run.busy} onClick={() => change(d.address, false)}>
                {t('Remove', '移除')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small">{devices.isLoading ? '…' : t('No door devices yet.', '还没有检票设备。')}</p>
      )}
      <div className="field">
        <label htmlFor="staff-addr">{t('Device code (address)', '设备码（地址）')}</label>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <input id="staff-addr" className="input num" placeholder="0x…" spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off" value={addr} onChange={(e) => setAddr(e.target.value.trim())} />
          <button className="btn" type="button" onClick={() => setScan((s) => !s)} aria-pressed={scan}>
            {scan ? t('Stop', '停止') : t('Scan', '扫码')}
          </button>
        </div>
      </div>
      {scan && (
        <Scanner
          label={t('Scan the device code', '扫描设备码')}
          onResult={(text) => {
            const m = /0x[0-9a-fA-F]{40}/.exec(text);
            if (m) {
              setAddr(m[0]);
              setScan(false);
            }
          }}
        />
      )}
      <button className="btn btn--ink" disabled={!valid || run.busy} onClick={() => change(addr as Address, true)}>
        {t('Add door device', '添加检票设备')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </section>
  );
}

// ------------------------------------------------------------------ postpone

function Postpone({ ev }: { ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const { ctx } = useWallet();
  const run = useRun();
  const now = useNow();
  const s = ev.schedule;
  const [start, setStart] = useState(toLocalInput(s.start + 7 * 86400));
  const ns = fromLocalInput(start);
  const delta = ns - s.start;
  const newEnd = s.end + delta;
  const newDoors = s.doorsOpen + delta;
  const newSaleEnd = Math.max(s.saleEnd, Math.min(ns, s.saleEnd + delta));
  const eff = postponeEffect(s.originalStart, ns, ev.rules.thresholdDays);
  const left = 3 - ev.status.postponeCount;
  const tooLate = now >= s.start || now >= s.doorsOpen;
  const tooFar = ns > s.originalStart + 365 * 86400;
  const [ok, setOk] = useState(false);
  return (
    <section className="panel stack" aria-labelledby="postpone">
      <div>
        <h2 id="postpone">{t('Postpone', '延期')}</h2>
        <p className="small muted">
          {t(`You can move the event later up to 3 times (${left} left), only before it starts.`, `活动开始前最多可延期 3 次（还剩 ${left} 次）。`)}
        </p>
      </div>
      {tooLate || left <= 0 ? (
        <p className="note">
          {tooLate
            ? t('Doors have opened, so the event can no longer move: people may already be inside.', '已经开门，活动不能再延期：可能已有人入场。')
            : t('No postponements left.', '已没有延期次数。')}
        </p>
      ) : (
        <>
          <div className="field">
            <label htmlFor="pp-start">{t('New start', '新的开始时间')}</label>
            <input id="pp-start" type="datetime-local" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
            <span className="hint">
              {t('End, doors and sale close move by the same amount:', '结束、开门和停售时间同步顺延：')} {fmtDateTime(newEnd, lang)}
            </span>
          </div>
          {tooFar ? (
            <p className="err">{t('An event can move at most one year past its original date.', '活动最多只能比原定日期推迟一年。')}</p>
          ) : delta > 0 ? (
            <p className={eff.opensRefunds ? 'note note--warn' : 'note'}>
              {eff.opensRefunds
                ? t(
                    `This is ${eff.delayDays} days after the original date, which reaches your locked threshold of ${ev.rules.thresholdDays || 1} days. Every holder of an unused ticket will be able to refund in full until the new start.`,
                    `新日期比原定晚 ${eff.delayDays} 天，达到你锁定的 ${ev.rules.thresholdDays || 1} 天门槛。所有未使用门票的持有人在新开场前都可全额退款。`,
                  )
                : t(
                    `This is ${eff.delayDays} days after the original date, under your locked threshold of ${ev.rules.thresholdDays} days. Tickets stay valid and refunds do not open.`,
                    `新日期比原定晚 ${eff.delayDays} 天，未达到你锁定的 ${ev.rules.thresholdDays} 天门槛。门票继续有效，不开放退款。`,
                  )}
            </p>
          ) : (
            <p className="err">{t('Pick a time later than the current start.', '请选择比当前开始时间更晚的时间。')}</p>
          )}
          <label className="check">
            <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
            <span>{t('I want to move the event to this date.', '我确认把活动改到这个日期。')}</span>
          </label>
          <button
            className="btn btn--ink"
            disabled={!ok || delta <= 0 || tooFar || run.busy}
            onClick={() => run.run(async () => postpone(await ctx(), ev.id, ns, newEnd, newDoors, newSaleEnd), { toast: t('Event postponed', '活动已延期'), tx: (r) => r.hash })}
          >
            {t('Postpone the event', '延期活动')}
          </button>
          {run.busy && <Working />}
          <ErrorNote text={run.error} />
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ details

function EditDetails({ ev }: { ev: EventData }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  const [desc, setDesc] = useState(ev.meta.description);
  const [venue, setVenue] = useState(ev.meta.venue);
  const [city, setCity] = useState(ev.meta.city ?? '');
  const [link, setLink] = useState(ev.meta.link ?? '');
  const [image, setImage] = useState(ev.meta.image ?? '');
  const json = JSON.stringify({
    ...JSON.parse(ev.rawMetadata && ev.rawMetadata.trim().startsWith('{') ? ev.rawMetadata : '{}'),
    description: desc.trim(),
    venue: venue.trim(),
    ...(city.trim() ? { city: city.trim() } : {}),
    ...(link.trim() ? { link: link.trim() } : {}),
    ...(image.trim() ? { image: image.trim() } : {}),
  });
  const tooLong = new TextEncoder().encode(json).length > 4096;
  return (
    <section className="panel stack" aria-labelledby="details">
      <div>
        <h2 id="details">{t('Edit details', '修改信息')}</h2>
        <p className="small muted">{t('Only the description and logistics can change. The rules cannot.', '只能修改简介和场地等信息，规则不能改。')}</p>
      </div>
      <div className="field">
        <label htmlFor="ed-desc">{t('Description', '简介')}</label>
        <textarea id="ed-desc" className="textarea" value={desc} onChange={(e) => setDesc(e.target.value)} />
      </div>
      {ev.meta.online ? (
        <div className="field">
          <label htmlFor="ed-link">{t('Event link (shown after check-in)', '活动链接（签到后显示）')}</label>
          <input id="ed-link" className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
        </div>
      ) : (
        <div className="grid grid--2">
          <div className="field">
            <label htmlFor="ed-venue">{t('Venue', '场地')}</label>
            <input id="ed-venue" className="input" value={venue} onChange={(e) => setVenue(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ed-city">{t('City', '城市')}</label>
            <input id="ed-city" className="input" value={city} onChange={(e) => setCity(e.target.value)} />
          </div>
        </div>
      )}
      <div className="field">
        <label htmlFor="ed-img">{t('Poster image', '海报图片')}</label>
        <input id="ed-img" className="input" value={image} onChange={(e) => setImage(e.target.value)} placeholder="https://" />
      </div>
      {tooLong && <p className="err">{t('Too long: keep it under 4 KB.', '太长了：请控制在 4 KB 以内。')}</p>}
      <button className="btn btn--ink" disabled={tooLong || run.busy || json === ev.rawMetadata} onClick={() => run.run(async () => updateMetadata(await ctx(), ev.id, json), { toast: t('Details saved', '信息已保存'), tx: (r) => r.hash })}>
        {t('Save details', '保存信息')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </section>
  );
}

// ------------------------------------------------------------------ cancel

function Cancel({ ev }: { ev: EventData }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  const [typed, setTyped] = useState('');
  const word = t('cancel', '取消');
  return (
    <section className="panel stack" aria-labelledby="cancel" style={{ borderColor: 'var(--stop)' }}>
      <h2 id="cancel">{t('Cancel the event', '取消活动')}</h2>
      <p>
        {ev.free
          ? t('Everyone’s tickets stop working. This cannot be undone.', '所有人的门票都会失效。此操作无法撤销。')
          : t(
              `Everyone can refund in full (${formatAmount(ev.status.escrow)} ${ev.symbol} is in escrow) and you will not be paid. This cannot be undone.`,
              `每个人都可以全额退款（托管中有 ${formatAmount(ev.status.escrow)} ${ev.symbol}），你将不会收到任何款项。此操作无法撤销。`,
            )}
      </p>
      <div className="field">
        <label htmlFor="cancel-word">{t(`Type “${word}” to confirm`, `输入“${word}”以确认`)}</label>
        <input id="cancel-word" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      </div>
      <button
        className="btn btn--danger"
        disabled={typed.trim().toLowerCase() !== word || run.busy}
        onClick={() => run.run(async () => cancelEvent(await ctx(), ev.id), { toast: t('Event cancelled. Refunds are open.', '活动已取消，退款已开放。'), tx: (r) => r.hash })}
      >
        {t('Cancel the event for everyone', '为所有人取消活动')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </section>
  );
}
