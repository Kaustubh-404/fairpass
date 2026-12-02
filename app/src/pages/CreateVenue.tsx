import { useMemo, useState } from 'react';
import {
  describeSlot,
  diningTemplate,
  formatAmount,
  movieTemplate,
  parseAmount,
  playTemplate,
  slotBatches,
  slotMetadata,
  slotParams,
  slotStarts,
  slugify,
  type SlotTemplate,
  type VenueKind,
} from '@fairpass/shared';
import { TOKENS } from '../env';
import { useLang, useT } from '../i18n';
import { checkCreateSlots, createSlots } from '../lib/actions';
import { chainNow, useOkbBalance } from '../lib/data';
import { href, navigate } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { dayStart } from '../lib/venues';
import { ErrorNote, useRun, Working } from '../components/Flow';
import { useConnectSheet } from '../components/Wallet';
import { EnforcedBy, RuleGroups } from './EventPage';

const isoDay = (unix: number) => {
  const d = new Date(unix * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fromIsoDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return Math.floor(new Date(y, (m || 1) - 1, d || 1).getTime() / 1000);
};
const csv = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

interface Draft {
  name: string;
  area: string;
  city: string;
  tags: string;
  about: string;
  costForTwo: string;
  depositOffBill: boolean;
  filmTitle: string;
  filmLang: string;
  filmCert: string;
  filmMins: string;
  filmGenre: string;
  filmFormat: string;
  sample: boolean;
  firstDay: string;
  days: number;
  times: string;
  capacity: string;
  price: string;
  token: string;
  cancelHours: number;
  lateMins: number;
  mins: string;
}

const DEFAULTS: Record<VenueKind, Partial<Draft>> = {
  dining: { times: '19:00, 20:00, 21:00', capacity: '6', price: '5', cancelHours: 24, days: 3 },
  play: { times: '07:00, 08:00, 18:00, 19:00, 20:00', capacity: '2', price: '12', cancelHours: 24, days: 3, mins: '60' },
  movie: { times: '18:30, 21:30', capacity: '60', price: '8', cancelHours: 2, days: 2, filmMins: '128' },
};

function fresh(kind: VenueKind): Draft {
  const today = dayStart(chainNow());
  return {
    name: '',
    area: '',
    city: '',
    tags: '',
    about: '',
    costForTwo: '',
    depositOffBill: true,
    filmTitle: '',
    filmLang: 'English',
    filmCert: 'UA',
    filmMins: '120',
    filmGenre: '',
    filmFormat: '2D',
    sample: true,
    firstDay: isoDay(today),
    days: 3,
    times: '',
    capacity: '',
    price: '',
    token: TOKENS[0]?.address ?? '',
    cancelHours: 24,
    lateMins: 15,
    mins: '60',
    ...DEFAULTS[kind],
  } as Draft;
}

/** List a restaurant, a court or a screening: its time slots go on sale with rules locked by the chips. */
export default function CreateVenue({ kind: kindParam }: { kind?: string }) {
  const t = useT();
  const { lang } = useLang();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const okb = useOkbBalance(address);
  const kind: VenueKind = kindParam === 'play' || kindParam === 'movie' ? kindParam : 'dining';
  const [d, setD] = useState<Draft>(() => fresh(kind));
  const [shownKind, setShownKind] = useState(kind);
  if (shownKind !== kind) {
    setShownKind(kind);
    setD(fresh(kind));
  }
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const run = useRun();
  const [progress, setProgress] = useState<string>();

  const token = TOKENS.find((x) => x.address === d.token) ?? TOKENS[0];
  const placeId = slugify(d.name);
  const plan = useMemo(() => {
    let price = 0n;
    try {
      price = parseAmount(d.price || '0');
    } catch {
      return { error: t('Enter a price like 5 or 12.50.', '请输入价格，例如 5 或 12.50。') };
    }
    const cap = Math.floor(Number(d.capacity));
    if (!(cap >= 1 && cap <= 1000)) return { error: t('Capacity must be 1 to 1,000 per slot.', '每个时段容量需在 1 到 1000 之间。') };
    if (price <= 0n) return { error: t('Set a price above zero.', '价格必须大于 0。') };
    const mins = kind === 'movie' ? Number(d.filmMins) : Number(d.mins);
    if (kind !== 'dining' && !(mins >= 15 && mins <= 600)) return { error: t('Length must be 15 to 600 minutes.', '时长需在 15 到 600 分钟之间。') };
    const tpl: SlotTemplate =
      kind === 'dining'
        ? diningTemplate({ deposit: price, tables: cap, cancelHours: d.cancelHours, lateMins: d.lateMins })
        : kind === 'play'
          ? playTemplate({ price, courts: cap, mins, cancelHours: d.cancelHours })
          : movieTemplate({ price, seats: cap, mins, cancelHours: d.cancelHours });
    const now = chainNow();
    const saleStart = now - 60;
    const starts = slotStarts(fromIsoDay(d.firstDay), d.days, csv(d.times), now + tpl.saleCloses + 20 * 60);
    if (!starts.length) return { error: t('Add at least one time that is still ahead, like 19:00.', '请至少添加一个未来的时间，例如 19:00。') };
    // Slots too close to cancel for free must be their own batch (a template's deadline is all or nothing).
    const cancellable = starts.filter((s) => !tpl.cancelBefore || s - tpl.cancelBefore > saleStart);
    const fixed = starts.filter((s) => !cancellable.includes(s));
    const batches = [...slotBatches(fixed), ...slotBatches(cancellable)];
    return { tpl, saleStart, starts, batches, price, cap };
  }, [d, kind, t]);

  const placeOk = d.name.trim().length >= 2 && (kind !== 'movie' || d.filmTitle.trim().length >= 1);
  const film =
    kind === 'movie'
      ? {
          id: slugify(d.filmTitle),
          title: d.filmTitle.trim(),
          lang: d.filmLang.trim(),
          cert: d.filmCert.trim(),
          mins: Number(d.filmMins) || 0,
          genre: d.filmGenre.trim() || undefined,
          format: d.filmFormat.trim() || undefined,
          sample: d.sample,
        }
      : undefined;
  const metadata = slotMetadata({
    kind,
    place: {
      id: placeId,
      name: d.name.trim(),
      area: d.area.trim() || undefined,
      tags: csv(d.tags).slice(0, 6),
      costForTwo: kind === 'dining' && Number(d.costForTwo) > 0 ? Math.round(Number(d.costForTwo)) : undefined,
      depositOffBill: kind === 'dining' ? d.depositOffBill : undefined,
      about: d.about.trim() || undefined,
    },
    city: d.city.trim() || undefined,
    film,
    lang,
  });
  const title = (kind === 'movie' ? film!.title : kind === 'dining' ? `${d.name.trim()} · Table` : `${d.name.trim()} · ${csv(d.tags)[0] ?? 'Court'}`).slice(0, 96);
  const preview =
    'tpl' in plan && plan.tpl && plan.starts?.length
      ? (() => {
          const p = slotParams(plan.tpl, token.address, plan.starts[plan.starts.length - 1], plan.saleStart);
          return describeSlot(kind, { ...p, priceCents: Number(plan.price / 10_000n) }, token.symbol, lang, kind === 'dining' && d.depositOffBill);
        })()
      : [];

  const submit = () =>
    run.run(
      async () => {
        if (!('batches' in plan) || !plan.batches || !plan.tpl) throw new Error(plan.error ?? 'Check the form.');
        const c = await ctx();
        const ids: bigint[] = [];
        for (const [i, b] of plan.batches.entries()) {
          setProgress(t(`Transaction ${i + 1} of ${plan.batches.length}`, `第 ${i + 1}/${plan.batches.length} 笔交易`));
          const p = slotParams(plan.tpl, token.address, b.start, plan.saleStart);
          const why = await checkCreateSlots(c.account, p, b.offsets, title, metadata);
          if (why) throw new Error(why);
          ids.push(...(await createSlots(c, p, b.offsets, title, metadata)));
        }
        setProgress(undefined);
        return ids;
      },
      { toast: t('Your times are on sale', '时段已开放预订') },
    ).then((ids) => {
      if (!ids?.length) return;
      if (kind === 'movie') navigate(`/movies/${film!.id}`);
      else navigate(`/v/${address}/${placeId}`);
    });

  const kinds: { k: VenueKind; label: string }[] = [
    { k: 'dining', label: t('Restaurant', '餐厅') },
    { k: 'play', label: t('Court or turf', '球场') },
    { k: 'movie', label: t('Screening', '放映') },
  ];
  const unit = kind === 'dining' ? t('Tables per time', '每个时段的桌数') : kind === 'play' ? t('Courts per slot', '每个时段的场地数') : t('Seats', '座位数');
  const priceLabel = kind === 'dining' ? t('Deposit per table', '每桌押金') : kind === 'play' ? t('Price per slot', '每个时段价格') : t('Price per seat', '每座价格');

  return (
    <div className="wrap wrap--narrow">
      <div className="page-head">
        <h1>{t('List your venue', '入驻你的场地')}</h1>
        <p>
          {t(
            'Put your times on sale. Every slot gets rules guests can trust: deposits come back if they cancel in time, and you keep them if they don’t show.',
            '开放你的时段。每个时段都有客人信得过的规则：按时取消押金退回，没到就归你。',
          )}{' '}
          <a href={href('/create')}>{t('Selling tickets for an event instead?', '要为活动卖票？')}</a>
        </p>
      </div>

      <div className="seg" role="group" aria-label={t('What are you listing', '你要发布什么')} style={{ marginBottom: '1.25rem' }}>
        {kinds.map((x) => (
          <a key={x.k} className="segbtn" href={href(`/list/${x.k}`)} aria-current={x.k === kind ? 'page' : undefined}>
            {x.label}
          </a>
        ))}
      </div>

      <div className="stack" style={{ ['--gap' as string]: '1.25rem' }}>
        <section className="panel stack" aria-labelledby="v-details">
          <h2 id="v-details">{kind === 'movie' ? t('Cinema', '影院') : t('Your place', '你的场地')}</h2>
          <Text id="name" label={kind === 'movie' ? t('Cinema or venue name', '影院或场地名称') : t('Name', '名称')} value={d.name} on={(v) => set('name', v)} max={80} />
          <div className="grid grid--2">
            <Text id="area" label={t('Area or street', '区域或街道')} value={d.area} on={(v) => set('area', v)} max={80} />
            <Text id="city" label={t('City', '城市')} value={d.city} on={(v) => set('city', v)} max={80} />
          </div>
          <Text
            id="tags"
            label={kind === 'dining' ? t('Cuisines (comma separated)', '菜系（用逗号分隔）') : kind === 'play' ? t('Sports (comma separated)', '运动（用逗号分隔）') : t('Formats (comma separated)', '放映格式（用逗号分隔）')}
            value={d.tags}
            on={(v) => set('tags', v)}
            max={120}
          />
          {kind === 'dining' && (
            <>
              <Text id="cost" label={t(`Typical bill for two (${token.symbol})`, `两人消费（${token.symbol}）`)} value={d.costForTwo} on={(v) => set('costForTwo', v)} max={8} numeric />
              <label className="check">
                <input type="checkbox" checked={d.depositOffBill} onChange={(e) => set('depositOffBill', e.target.checked)} />
                <span>{t('Take the deposit off the bill (shown to guests as your promise)', '押金可抵扣账单（作为你的承诺展示给客人）')}</span>
              </label>
            </>
          )}
          <div className="field">
            <label htmlFor="about">{t('About (optional)', '简介（可选）')}</label>
            <textarea id="about" className="textarea" maxLength={600} value={d.about} onChange={(e) => set('about', e.target.value)} />
          </div>
        </section>

        {kind === 'movie' && (
          <section className="panel stack" aria-labelledby="v-film">
            <h2 id="v-film">{t('Film', '电影')}</h2>
            <Text id="ftitle" label={t('Title', '片名')} value={d.filmTitle} on={(v) => set('filmTitle', v)} max={80} />
            <div className="grid grid--2">
              <Text id="flang" label={t('Language', '语言')} value={d.filmLang} on={(v) => set('filmLang', v)} max={24} />
              <Text id="fcert" label={t('Certificate', '分级')} value={d.filmCert} on={(v) => set('filmCert', v)} max={8} />
              <Text id="fmins" label={t('Runtime (minutes)', '片长（分钟）')} value={d.filmMins} on={(v) => set('filmMins', v)} max={3} numeric />
              <Text id="fgenre" label={t('Genre', '类型')} value={d.filmGenre} on={(v) => set('filmGenre', v)} max={40} />
              <Text id="fformat" label={t('Format', '格式')} value={d.filmFormat} on={(v) => set('filmFormat', v)} max={16} />
            </div>
            <label className="check">
              <input type="checkbox" checked={d.sample} onChange={(e) => set('sample', e.target.checked)} />
              <span>{t('This is a sample film for a demo (labelled “Sample” everywhere)', '这是演示用的示例电影（处处标注“示例”）')}</span>
            </label>
          </section>
        )}

        <section className="panel stack" aria-labelledby="v-slots">
          <h2 id="v-slots">{t('Times', '时段')}</h2>
          <div className="grid grid--2">
            <div className="field">
              <label htmlFor="first">{t('First day', '第一天')}</label>
              <input id="first" className="input" type="date" value={d.firstDay} onChange={(e) => set('firstDay', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="days">{t('For how many days', '持续天数')}</label>
              <select id="days" className="select" value={d.days} onChange={(e) => set('days', Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 7, 10, 14].map((n) => (
                  <option key={n} value={n}>
                    {lang === 'zh' ? `${n} 天` : `${n} day${n === 1 ? '' : 's'}`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Text id="times" label={t('Start times each day (comma separated, 24h)', '每天的开始时间（逗号分隔，24 小时制）')} value={d.times} on={(v) => set('times', v)} max={200} />
          <div className="grid grid--2">
            <Text id="cap" label={unit} value={d.capacity} on={(v) => set('capacity', v)} max={4} numeric />
            <Text id="price" label={`${priceLabel} (${token.symbol})`} value={d.price} on={(v) => set('price', v)} max={10} numeric />
            {kind === 'play' && <Text id="mins" label={t('Slot length (minutes)', '时段长度（分钟）')} value={d.mins} on={(v) => set('mins', v)} max={3} numeric />}
            <div className="field">
              <label htmlFor="cancel">{t('Free cancellation until', '免费取消截止')}</label>
              <select id="cancel" className="select" value={d.cancelHours} onChange={(e) => set('cancelHours', Number(e.target.value))}>
                {[0, 1, 2, 3, 6, 12, 24, 48].map((h) => (
                  <option key={h} value={h}>
                    {h === 0 ? t('No free cancellation', '不可免费取消') : lang === 'zh' ? `开始前 ${h} 小时` : `${h} hour${h === 1 ? '' : 's'} before`}
                  </option>
                ))}
              </select>
            </div>
            {kind === 'dining' && (
              <div className="field">
                <label htmlFor="late">{t('Hold the table for', '保留餐桌')}</label>
                <select id="late" className="select" value={d.lateMins} onChange={(e) => set('lateMins', Number(e.target.value))}>
                  {[10, 15, 20, 30, 45].map((m) => (
                    <option key={m} value={m}>
                      {lang === 'zh' ? `${m} 分钟` : `${m} minutes`}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {TOKENS.length > 1 && (
              <div className="field">
                <label htmlFor="token">{t('Paid in', '支付币种')}</label>
                <select id="token" className="select" value={d.token} onChange={(e) => set('token', e.target.value)}>
                  {TOKENS.map((x) => (
                    <option key={x.address} value={x.address}>
                      {x.symbol}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </section>

        <section className="panel stack" aria-labelledby="v-review">
          <h2 id="v-review">{t('These rules lock forever', '这些规则将永久锁定')}</h2>
          {'error' in plan && plan.error ? (
            <p className="note note--warn">{plan.error}</p>
          ) : 'starts' in plan && plan.starts ? (
            <>
              <p className="num">
                {t(
                  `${plan.starts.length} time slot${plan.starts.length === 1 ? '' : 's'}, ${formatAmount(plan.price!)} ${token.symbol} each, in ${plan.batches!.length} transaction${plan.batches!.length === 1 ? '' : 's'}.`,
                  `${plan.starts.length} 个时段，每个 ${formatAmount(plan.price!)} ${token.symbol}，共 ${plan.batches!.length} 笔交易。`,
                )}
              </p>
              <RuleGroups lines={preview} />
              <EnforcedBy />
              <p className="xs muted">
                {t('You are paid 1 hour after each slot, minus 1%. Bills paid through FairPass go straight to your wallet with no cut.', '每个时段结束 1 小时后结算给你，扣除 1%。通过 FairPass 支付的账单直接进入你的钱包，不抽成。')}
              </p>
            </>
          ) : null}
          {!isConnected ? (
            <button className="btn btn--primary btn--block" onClick={connect.open}>
              {t('Connect a wallet to list', '连接钱包以发布')}
            </button>
          ) : (
            <button className="btn btn--primary btn--block" disabled={run.busy || !placeOk || ('error' in plan && !!plan.error)} onClick={submit}>
              {t('Put these times on sale', '开放这些时段')}
            </button>
          )}
          {isConnected && okb.data === 0n && <p className="xs muted">{t('Listing needs a little OKB for gas.', '发布需要少量 OKB 作为 gas。')}</p>}
          {run.busy && <Working>{progress}</Working>}
          <ErrorNote text={run.error} />
        </section>
      </div>
      {connect.sheet}
    </div>
  );
}

function Text({ id, label, value, on, max, numeric }: { id: string; label: string; value: string; on: (v: string) => void; max: number; numeric?: boolean }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" value={value} maxLength={max} inputMode={numeric ? 'decimal' : undefined} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
