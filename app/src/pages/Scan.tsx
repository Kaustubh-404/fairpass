import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IS_LOCAL } from '../env';
import { useLang, useT } from '../i18n';
import { setStaff } from '../lib/actions';
import { publicClient } from '../lib/client';
import { useEvent, useNow, type EventData } from '../lib/data';
import { fundOnFork } from '../lib/devWallet';
import { isStaffOf, loadQueue, saveQueue, sessionAccount, submitScan, verifyPass, type QueuedScan, type Refusal, type ScanResult } from '../lib/door';
import { fmtDateTime, sameAddr, short } from '../lib/format';
import { href, idParam } from '../lib/router';
import { useGasless, useWallet } from '../lib/wallet';
import { ErrorNote, useRun, Working } from '../components/Flow';
import { IBack } from '../components/Icons';
import { QR } from '../components/QR';
import { Scanner } from '../components/Scanner';
import { useConnectSheet } from '../components/Wallet';

export default function Scan({ id }: { id?: string }) {
  const t = useT();
  const eventId = idParam(id);
  const q = useEvent(eventId);
  if (!eventId || q.isError)
    return (
      <div className="wrap page-head">
        <h1>{t('Event not found', '找不到活动')}</h1>
        <p>
          <a className="btn" href={href('/org')}>
            {t('Your events', '你的活动')}
          </a>
        </p>
      </div>
    );
  if (!q.data)
    return (
      <div className="wrap page-head">
        <div className="skeleton" />
      </div>
    );
  return <ScanView ev={q.data} />;
}

function ScanView({ ev }: { ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow(10_000);
  const qc = useQueryClient();
  const session = sessionAccount(ev.id);
  const gasless = useGasless();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const run = useRun();
  const [tone, setTone] = useState(() => {
    try {
      return localStorage.getItem(TONE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const authorized = useQuery({ queryKey: ['isStaff', ev.id.toString(), session.address], queryFn: () => isStaffOf(ev.id, session.address), refetchInterval: 15_000 });
  const deviceOkb = useQuery({ queryKey: ['okb', session.address], queryFn: () => publicClient.getBalance({ address: session.address }), refetchInterval: 20_000 });
  const [camera, setCamera] = useState(false);
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [admitted, setAdmitted] = useState(0);
  const [queue, setQueue] = useState<QueuedScan[]>(() => loadQueue(ev.id));
  const busyRef = useRef(false);
  const isOrganizer = sameAddr(address, ev.rules.organizer);
  const useRelayer = gasless.available;
  const canSendDirect = (deviceOkb.data ?? 0n) > 0n;

  const handle = useCallback(
    async (text: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const v = await verifyPass(ev.id, text);
        if (!v.ok) {
          setResult(v);
          return;
        }
        const r = await submitScan(ev.id, v.ticketId, v.validUntil!, v.sig!, useRelayer || !canSendDirect);
        if (r.ok && r.queued) {
          const item = { ticketId: v.ticketId.toString(), validUntil: v.validUntil!.toString(), holderSig: v.sig!, at: Date.now() };
          setQueue((q) => {
            const nq = [...q.filter((x) => x.ticketId !== item.ticketId), item];
            saveQueue(ev.id, nq);
            return nq;
          });
        }
        if (r.ok) setAdmitted((n) => n + 1);
        setResult(r);
        qc.invalidateQueries({ queryKey: ['event', ev.id.toString()] });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [ev.id, useRelayer, canSendDirect, qc],
  );

  // Offline tolerance: retry queued scans whenever a path is available.
  const flush = useCallback(async () => {
    const q = loadQueue(ev.id);
    if (!q.length) return;
    const rest: QueuedScan[] = [];
    for (const item of q) {
      const r = await submitScan(ev.id, BigInt(item.ticketId), BigInt(item.validUntil), item.holderSig, useRelayer || !canSendDirect);
      if (r.ok && r.queued) rest.push(item);
    }
    saveQueue(ev.id, rest);
    setQueue(rest);
  }, [ev.id, useRelayer, canSendDirect]);
  useEffect(() => {
    const id = setInterval(flush, 20_000);
    return () => clearInterval(id);
  }, [flush]);

  useEffect(() => {
    if (!result) return;
    const id = setTimeout(() => setResult(null), result.ok ? 2500 : 4500);
    return () => clearTimeout(id);
  }, [result]);

  // ADMITTED / REFUSED is also felt (and, if switched on, heard): staff eyes are on the queue.
  useEffect(() => {
    if (result) feedback(result.ok, tone);
  }, [result, tone]);

  const doorsOpen = now >= ev.schedule.doorsOpen && now <= ev.schedule.end;
  const doorsLine = doorsOpen
    ? t(`Doors are open until ${fmtDateTime(ev.schedule.end, lang)}.`, `开放入场至 ${fmtDateTime(ev.schedule.end, lang)}。`)
    : now < ev.schedule.doorsOpen
      ? t(`Doors open ${fmtDateTime(ev.schedule.doorsOpen, lang)}. Passes are refused until then.`, `${fmtDateTime(ev.schedule.doorsOpen, lang)} 开门。在此之前入场码会被拒绝。`)
      : t('Doors are closed: the event has ended.', '已关门：活动已结束。');
  const exitTo = isOrganizer ? href(`/org/${ev.id}`) : href(`/e/${ev.id}`);

  return (
    <>
      <div className="scanbar">
        <a className="btn btn--sm" href={exitTo}>
          <IBack width={18} height={18} /> {t('Exit', '退出')}
        </a>
        <h1 className="scanbar__title">
          {ev.title}
          <small>{t('Door scanner', '检票')}</small>
        </h1>
      </div>
      <div className="wrap stack" style={{ maxWidth: 640, paddingTop: '1rem', ['--gap' as string]: '1rem' }}>
        <p className="small">{doorsLine}</p>

        {authorized.data === undefined ? (
          <div className="skeleton" style={{ minHeight: 200 }} />
        ) : !authorized.data ? (
          <section className="panel stack" aria-labelledby="device">
            <h2 id="device" style={{ fontSize: 'var(--fs-xl)' }}>
              {t('Waiting for the organizer to authorize this phone', '等待主办方授权这台手机')}
            </h2>
            <div className="waiting__row small">
              <span className="spinner" aria-hidden="true" />
              <span>{t('This page checks every 15 seconds and opens the scanner by itself.', '本页每 15 秒检查一次，授权后会自动打开检票。')}</span>
            </div>
            {isOrganizer ? (
              <>
                <p>{t('You are the organizer. Authorize this phone in one tap (a tiny bit of OKB gas).', '你是主办方。一键授权这台手机（极少量 OKB gas）。')}</p>
                <button
                  className="btn btn--primary btn--lg btn--block"
                  disabled={run.busy}
                  onClick={() =>
                    run.run(
                      async () => {
                        const r = await setStaff(await ctx(), ev.id, session.address, true);
                        authorized.refetch();
                        return r;
                      },
                      { toast: t('This phone can scan now', '这台手机可以检票了'), tx: (r) => r.hash },
                    )
                  }
                >
                  {t('Authorize this phone', '授权这台手机')}
                </button>
                {run.busy && <Working />}
                <ErrorNote text={run.error} />
              </>
            ) : (
              <>
                <p className="small">
                  {t('Show this device code to the organizer. They add it once from their dashboard, under Door devices.', '把这个设备码给主办方看。他们在管理台的“检票设备”中添加一次即可。')}
                </p>
                <div style={{ maxWidth: 220 }}>
                  <QR value={session.address} label={t('Device code', '设备码')} />
                </div>
                <p className="xs mono-addr">{session.address}</p>
                {!isConnected && (
                  <details>
                    <summary className="disclose">{t('Are you the organizer?', '你是主办方吗？')}</summary>
                    <div className="stack" style={{ ['--gap' as string]: '0.5rem' }}>
                      <p className="small">{t('Connect your organizer wallet to authorize this phone in one tap.', '连接你的主办方钱包，即可一键授权这台手机。')}</p>
                      <button className="btn" onClick={connect.open}>
                        {t('Connect a wallet', '连接钱包')}
                      </button>
                    </div>
                  </details>
                )}
              </>
            )}
          </section>
        ) : (
          <section className="stack" aria-labelledby="scan" style={{ ['--gap' as string]: '0.85rem' }}>
            <h2 id="scan" className="sr-only">
              {t('Scan tickets', '扫描门票')}
            </h2>
            <div className="counter">
              <b>{admitted}</b>
              <span>{t('admitted on this phone', '人在本机入场')}</span>
              <span className="small muted">{t(`${ev.status.checkedIn} in total`, `合计 ${ev.status.checkedIn} 人`)}</span>
            </div>
            {camera ? (
              <Scanner label={t('Point the camera at a door pass', '将摄像头对准入场码')} onResult={handle} paused={busy || !!result} />
            ) : (
              <button className="btn btn--primary btn--lg btn--block" style={{ minHeight: 64 }} onClick={() => setCamera(true)}>
                {t('Start scanning', '开始扫码')}
              </button>
            )}
            {camera && (
              <button className="btn" onClick={() => setCamera(false)}>
                {t('Stop camera', '关闭摄像头')}
              </button>
            )}
            {busy && <Working>{t('Checking the pass…', '正在校验入场码…')}</Working>}
            <form
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                if (manual.trim()) handle(manual.trim()).then(() => setManual(''));
              }}
            >
              <label htmlFor="manual">{t('Or paste a pass code', '或粘贴入场码')}</label>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input id="manual" className="input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="fp1.…" autoComplete="off" autoCapitalize="none" autoCorrect="off" enterKeyHint="go" spellCheck={false} />
                <button className="btn btn--ink" type="submit" disabled={busy}>
                  {t('Check', '校验')}
                </button>
              </div>
            </form>
            {queue.length > 0 && (
              <div className="note note--warn spread">
                <span>{t(`${queue.length} scan(s) waiting to sync.`, `${queue.length} 条扫码记录等待同步。`)}</span>
                <button className="btn btn--sm" onClick={flush}>
                  {t('Retry now', '立即重试')}
                </button>
              </div>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={tone}
                onChange={(e) => {
                  setTone(e.target.checked);
                  try {
                    localStorage.setItem(TONE_KEY, e.target.checked ? '1' : '0');
                  } catch {
                    /* ignore */
                  }
                }}
              />
              <span>{t('Beep on each scan', '每次扫码时发出提示音')}</span>
            </label>
            <p className="xs muted">
              <span className="pill pill--go">{t('Authorized', '已授权')}</span> {t('This phone:', '本机：')} <span className="mono-addr">{short(session.address)}</span>
            </p>
          </section>
        )}

        {!useRelayer && (
          <p className="note note--warn">
            {canSendDirect
              ? t('Gas-free scanning is unavailable, so this phone pays a tiny bit of OKB per scan from its own balance.', '免 gas 检票不可用，本设备将从自己的余额为每次扫码支付极少量 OKB。')
              : t('Gas-free scanning is unavailable and this phone has no OKB. Scans are checked and queued, then sent once a path is available. Send a little OKB to the device code to scan directly.', '免 gas 检票不可用，且本设备没有 OKB。扫码会先校验并排队，等可用时再发送。给设备码转少量 OKB 即可直接检票。')}
            {IS_LOCAL && !canSendDirect && (
              <button
                className="btn btn--sm"
                style={{ marginLeft: '0.5rem' }}
                onClick={async () => {
                  await fundOnFork(session.address, 0);
                  deviceOkb.refetch();
                }}
              >
                {t('Fund device (local fork)', '给设备充值（本地分叉链）')}
              </button>
            )}
          </p>
        )}
      </div>
      {connect.sheet}
      {result && <ResultScreen result={result} onClose={() => setResult(null)} />}
    </>
  );
}

const TONE_KEY = 'fairpass:scanTone';
let audio: AudioContext | null = null;
/** A short buzz (and optional beep): one pulse for ADMITTED, a stutter for REFUSED. */
function feedback(ok: boolean, tone: boolean) {
  try {
    navigator.vibrate?.(ok ? 90 : [70, 60, 70, 60, 180]);
  } catch {
    /* not supported */
  }
  if (!tone) return;
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = ok ? 'sine' : 'square';
    osc.frequency.value = ok ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + (ok ? 0.12 : 0.35));
  } catch {
    /* no audio */
  }
}

function ResultScreen({ result, onClose }: { result: ScanResult; onClose: () => void }) {
  const t = useT();
  const reasons: Record<Refusal, string> = {
    badpass: t('This is not a FairPass door pass.', '这不是 FairPass 入场码。'),
    wrongevent: t('This ticket is for a different event.', '这张票属于其他活动。'),
    used: t('Already used. Each ticket opens the door once.', '已使用过。每张票只能入场一次。'),
    cancelled: t('The event was cancelled.', '活动已取消。'),
    notopen: t('Doors are not open yet.', '还没到开门时间。'),
    closed: t('Doors are closed.', '已关门。'),
    badsig: t('The pass was not made by the current ticket holder (sold or given away?).', '入场码不是当前持票人生成的（票已转售或赠送？）。'),
    expired: t('This pass expired, ask the holder to refresh it.', '入场码已过期，请持票人刷新。'),
    ahead: t('This pass is dated too far ahead, ask the holder to refresh it.', '入场码的有效期超出范围，请持票人刷新。'),
    unknown: t('This ticket does not exist (refunded?).', '这张票不存在（已退款？）。'),
    error: t('Could not check in.', '无法完成入场。'),
  };
  const cls = !result.ok ? 'scanresult scanresult--stop' : result.queued ? 'scanresult scanresult--queued' : 'scanresult scanresult--go';
  return (
    <button className={cls} onClick={onClose} autoFocus aria-live="assertive">
      <span className="scanresult__word">{result.ok ? t('ADMITTED', '可以入场') : t('REFUSED', '拒绝入场')}</span>
      {result.ticketId !== undefined && <span className="scanresult__num">No. {result.ticketId.toString()}</span>}
      <p>
        {result.ok
          ? result.queued
            ? t('Pass checked. The check-in will sync when the connection is back.', '入场码已校验，联网后自动同步入场记录。')
            : t('Checked in on X Layer.', '已在 X Layer 上完成入场。')
          : result.reason === 'error' && result.detail
            ? result.detail
            : reasons[result.reason]}
      </p>
      <span className="small">{t('Tap to scan the next ticket', '点击继续扫码')}</span>
    </button>
  );
}
