import { Children, cloneElement, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ATTEND_OPTIONS, CAP_OPTIONS, describeRules, fmtDuration, formatAmount, maxResaleCents, parseAmount, type RulesLike } from '@fairpass/shared';
import { zeroAddress } from 'viem';
import { IS_LOCAL, PAY_SYMBOL, TOKENS } from '../env';
import { useLang, useT } from '../i18n';
import { checkCreateEvent, createEvent, type EventParams } from '../lib/actions';
import { fp, publicClient } from '../lib/client';
import { chainNow, CATEGORIES, useOkbBalance, type Category } from '../lib/data';
import { fmtDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import { href, navigate } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, useRun, Working } from '../components/Flow';
import { ILock } from '../components/Icons';
import { useToast } from '../components/Toast';
import { useConnectSheet } from '../components/Wallet';
import { EnforcedBy, RuleGroups } from './EventPage';

interface Draft {
  title: string;
  organizer: string;
  description: string;
  online: boolean;
  venue: string;
  city: string;
  link: string;
  image: string;
  category: Category;
  free: boolean;
  token: string;
  price: string;
  capacity: string;
  walletLimit: string;
  start: string;
  end: string;
  doorsOpen: string;
  saleStart: string;
  saleEnd: string;
  capCode: number;
  royaltyPct: string;
  giftsAllowed: boolean;
  cutoffHours: number;
  thresholdDays: number;
  voluntary: boolean;
  voluntaryDaysBefore: number;
  holdHours: number;
  attendCode: number;
}

const H = 3600;
const D = 86400;

function defaults(): Draft {
  const now = chainNow();
  const d = new Date((now + 14 * D) * 1000);
  d.setHours(19, 0, 0, 0);
  const start = Math.floor(d.getTime() / 1000);
  return {
    title: '',
    organizer: '',
    description: '',
    online: false,
    venue: '',
    city: '',
    link: '',
    image: '',
    category: 'concert',
    free: false,
    token: TOKENS[0].address,
    price: '20',
    capacity: '200',
    walletLimit: '4',
    start: toLocalInput(start),
    end: toLocalInput(start + 3 * H),
    doorsOpen: toLocalInput(start - H),
    saleStart: toLocalInput(now - (now % 60)),
    saleEnd: toLocalInput(start),
    ...PRESETS.concert.rules,
  };
}

type RuleFields = Pick<Draft, 'capCode' | 'royaltyPct' | 'giftsAllowed' | 'cutoffHours' | 'thresholdDays' | 'voluntary' | 'voluntaryDaysBefore' | 'holdHours' | 'attendCode'>;
type PresetKey = 'meetup' | 'concert' | 'workshop';
const PRESET_KEYS: PresetKey[] = ['meetup', 'concert', 'workshop'];
const PRESETS: Record<PresetKey, { rules: RuleFields }> = {
  meetup: { rules: { capCode: 1, royaltyPct: '0', giftsAllowed: true, cutoffHours: 2, thresholdDays: 1, voluntary: true, voluntaryDaysBefore: 1, holdHours: 24, attendCode: 0 } },
  concert: { rules: { capCode: 3, royaltyPct: '5', giftsAllowed: true, cutoffHours: 1, thresholdDays: 7, voluntary: false, voluntaryDaysBefore: 7, holdHours: 72, attendCode: 3 } },
  workshop: { rules: { capCode: 1, royaltyPct: '0', giftsAllowed: true, cutoffHours: 24, thresholdDays: 1, voluntary: true, voluntaryDaysBefore: 3, holdHours: 48, attendCode: 2 } },
};

/** Which preset suits a kind of event (sports draws a crowd like a concert; "other" has no default). */
const presetFor = (c: Category): PresetKey | null => (c === 'meetup' ? 'meetup' : c === 'workshop' ? 'workshop' : c === 'concert' || c === 'sports' ? 'concert' : null);
const RULE_KEYS = Object.keys(PRESETS.concert.rules) as (keyof RuleFields)[];
const matchingPreset = (d: Draft): PresetKey | undefined => PRESET_KEYS.find((k) => RULE_KEYS.every((f) => d[f] === PRESETS[k].rules[f]));

/** Field id for each draft key, to move focus to the first problem. */
const FIELD_ID: Partial<Record<keyof Draft, string>> = {
  title: 'title',
  organizer: 'org',
  description: 'desc',
  venue: 'venue',
  link: 'link',
  image: 'image',
  price: 'price',
  capacity: 'capacity',
  walletLimit: 'wl',
  start: 'start',
  end: 'end',
  doorsOpen: 'doors',
  saleEnd: 'se',
  thresholdDays: 'thr',
  royaltyPct: 'roy',
  voluntaryDaysBefore: 'vol',
};

const DRAFT_KEY = 'fairpass:createDraft';
const bytes = (s: string) => new TextEncoder().encode(s).length;
const isHttps = (s: string) => {
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
};

function buildMetadata(d: Draft, lang: 'en' | 'zh') {
  const m: Record<string, unknown> = { description: d.description.trim(), venue: d.online ? '' : d.venue.trim() };
  if (!d.online && d.city.trim()) m.city = d.city.trim();
  if (d.online) m.online = true;
  if (d.online && d.link.trim()) m.link = d.link.trim();
  if (d.image.trim()) m.image = d.image.trim();
  if (d.organizer.trim()) m.organizer = d.organizer.trim();
  m.category = d.category;
  m.lang = lang;
  return JSON.stringify(m);
}

function toParams(d: Draft): { p: EventParams; priceCents: number } | null {
  let price = 0n;
  if (!d.free) {
    try {
      price = parseAmount(d.price);
    } catch {
      return null;
    }
  }
  const start = fromLocalInput(d.start);
  const p: EventParams = {
    token: d.free ? zeroAddress : (d.token as `0x${string}`),
    price,
    capacity: Number(d.capacity) || 0,
    walletLimit: Number(d.walletLimit) || 0,
    saleStart: fromLocalInput(d.saleStart),
    saleEnd: fromLocalInput(d.saleEnd),
    doorsOpen: fromLocalInput(d.doorsOpen),
    start,
    end: fromLocalInput(d.end),
    capCode: d.free ? 0 : d.capCode,
    giftsAllowed: d.giftsAllowed,
    resaleCutoff: d.cutoffHours * H,
    royaltyBps: d.free ? 0 : Math.round((Number(d.royaltyPct) || 0) * 100),
    holdSecs: d.holdHours * H,
    attendCode: d.free ? 0 : d.attendCode,
    thresholdDays: d.thresholdDays,
    voluntaryDeadline: !d.free && d.voluntary ? start - d.voluntaryDaysBefore * D : 0,
    selfCheckIn: d.online,
  };
  return { p, priceCents: Number(price / 10_000n) };
}

type Errors = Partial<Record<keyof Draft, string>>;

function validate(d: Draft, step: number, t: (e: string, z: string) => string, lang: 'en' | 'zh'): Errors {
  const e: Errors = {};
  if (step === 0) {
    const tb = bytes(d.title.trim());
    if (tb === 0) e.title = t('Give your event a name.', '请填写活动名称。');
    else if (tb > 96) e.title = t('Keep the name under 96 characters.', '名称请控制在 96 个字符以内。');
    if (d.organizer.trim().length > 80) e.organizer = t('Keep the organizer name under 80 characters.', '主办方名称请控制在 80 个字符以内。');
    if (!d.online && !d.venue.trim()) e.venue = t('Where is it? Add a venue.', '在哪里举办？请填写场地。');
    if (d.image.trim() && !isHttps(d.image.trim())) e.image = t('Use an https:// image link.', '请使用 https:// 开头的图片链接。');
    if (d.online && d.link.trim() && !isHttps(d.link.trim())) e.link = t('Use an https:// link.', '请使用 https:// 开头的链接。');
    if (bytes(buildMetadata(d, lang)) > 4096) e.description = t('The description is too long.', '简介太长了。');
  }
  if (step === 1) {
    if (!d.free) {
      try {
        if (parseAmount(d.price) <= 0n) e.price = t('Enter a price above zero, or make it free.', '请输入大于 0 的价格，或设为免费。');
      } catch {
        e.price = t('Enter an amount like 20 or 20.50.', '请输入金额，例如 20 或 20.50。');
      }
    }
    const cap = Number(d.capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 1_000_000) e.capacity = t('Between 1 and 1,000,000 tickets.', '票数需在 1 到 1,000,000 之间。');
    const wl = Number(d.walletLimit);
    if (!Number.isInteger(wl) || wl < 0 || wl > 255) e.walletLimit = t('Between 0 (no limit) and 255.', '需在 0（不限）到 255 之间。');
  }
  if (step === 2) {
    const s = fromLocalInput(d.start), en = fromLocalInput(d.end), doors = fromLocalInput(d.doorsOpen);
    const ss = fromLocalInput(d.saleStart), se = fromLocalInput(d.saleEnd);
    if (!s) e.start = t('Pick a start time.', '请选择开始时间。');
    if (!en || en <= s) e.end = t('The end must be after the start.', '结束时间必须晚于开始时间。');
    else if (en - s > 30 * D) e.end = t('An event can last at most 30 days.', '活动最长 30 天。');
    else if (en <= chainNow()) e.end = t('That is in the past.', '这个时间已经过去了。');
    if (!doors || doors >= en || doors + D < s) e.doorsOpen = t('Doors open at most 24 hours before the start, and before the end.', '开门时间最早为开始前 24 小时，且须早于结束。');
    if (!ss || !se || ss >= se) e.saleEnd = t('The sale must end after it starts.', '售票结束须晚于开始。');
    else if (se > s) e.saleEnd = t('The sale must end by the event start.', '售票须在活动开始前结束。');
  }
  if (step === 3 && (d.thresholdDays < 1 || d.thresholdDays > 365))
    e.thresholdDays = t('The postponement refund threshold can be at most 365 days.', '延期退款门槛最多 365 天。');
  if (step === 3 && !d.free) {
    const r = Number(d.royaltyPct);
    if (!Number.isFinite(r) || r < 0 || r > 10) e.royaltyPct = t('Between 0% and 10%.', '需在 0% 到 10% 之间。');
    if (d.voluntary && fromLocalInput(d.start) - d.voluntaryDaysBefore * D <= chainNow())
      e.voluntaryDaysBefore = t('That deadline is already in the past. Pick fewer days before the start.', '这个截止时间已经过去，请选择更少的天数。');
  }
  return e;
}

export default function Create() {
  const t = useT();
  const { lang } = useLang();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const toast = useToast();
  const okb = useOkbBalance(address);
  const [d, setD] = useState<Draft>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
      if (saved && typeof saved === 'object') {
        const merged = { ...defaults(), ...saved };
        if (!TOKENS.some((tk) => tk.address === merged.token)) merged.token = TOKENS[0].address;
        return merged;
      }
    } catch {
      /* ignore */
    }
    return defaults();
  });
  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const stepHead = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  // A new step replaces the form: move focus to its heading so it is announced (not on first load).
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    stepHead.current?.focus();
  }, [step]);
  const [agree, setAgree] = useState(false);
  const run = useRun();
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }, [d]);

  const accepted = useQuery({ queryKey: ['acceptedTokens'], queryFn: () => publicClient.readContract({ ...fp(), functionName: 'acceptedTokens' }), staleTime: Infinity });
  const tokens = TOKENS.filter((s) => !accepted.data || accepted.data.some((a) => a.toLowerCase() === s.address.toLowerCase()));
  const symbol = TOKENS.find((s) => s.address === d.token)?.symbol ?? PAY_SYMBOL;
  const errors = validate(d, step, t, lang);
  const err = (k: keyof Draft) => (showErrors ? errors[k] : undefined);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  /** Picking the kind of event also picks its rule preset, unless the rules were already customised. */
  const setCategory = (c: Category) =>
    setD((x) => {
      const want = presetFor(c);
      return want && matchingPreset(x) ? { ...x, category: c, ...PRESETS[want].rules } : { ...x, category: c };
    });
  const activePreset = matchingPreset(d);
  const echo = (v: string) => {
    const ts = fromLocalInput(v);
    return ts ? fmtDateTime(ts, lang) : undefined;
  };

  /** Moving the start drags the end, doors and sale end along, keeping their distances. */
  const setStart = (v: string) =>
    setD((x) => {
      const delta = fromLocalInput(v) - fromLocalInput(x.start);
      if (!fromLocalInput(v) || !Number.isFinite(delta)) return { ...x, start: v };
      const shift = (s: string) => toLocalInput(fromLocalInput(s) + delta);
      return { ...x, start: v, end: shift(x.end), doorsOpen: shift(x.doorsOpen), saleEnd: shift(x.saleEnd) };
    });

  const built = toParams(d);
  const rulesLike: RulesLike | null = built && {
    priceCents: built.priceCents,
    capacity: built.p.capacity,
    walletLimit: built.p.walletLimit,
    capCode: built.p.capCode,
    giftsAllowed: built.p.giftsAllowed,
    selfCheckIn: built.p.selfCheckIn,
    royaltyBps: built.p.royaltyBps,
    attendCode: built.p.attendCode,
    holdSecs: built.p.holdSecs,
    resaleCutoff: built.p.resaleCutoff,
    thresholdDays: built.p.thresholdDays,
    voluntaryDeadline: built.p.voluntaryDeadline,
  };
  const metadata = buildMetadata(d, lang);
  const dryRun = useQuery({
    queryKey: ['createDryRun', address, step === 4 ? JSON.stringify(built?.p, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) : null, d.title, metadata],
    enabled: step === 4 && !!address && !!built,
    queryFn: () => checkCreateEvent(address!, built!.p, d.title.trim(), metadata),
  });

  const steps = [t('Basics', '基本信息'), t('Tickets', '门票'), t('Dates', '日期'), t('Rules', '规则'), t('Review', '确认')];
  const errorKeys = Object.keys(errors) as (keyof Draft)[];
  const next = () => {
    if (errorKeys.length) {
      setShowErrors(true);
      // One announcement (the summary below), then focus lands on the first field to fix.
      const id = FIELD_ID[errorKeys[0]];
      if (id) setTimeout(() => document.getElementById(id)?.focus(), 0);
      return;
    }
    setShowErrors(false);
    setStep((s) => Math.min(4, s + 1));
  };
  const goTo = (i: number) => {
    setShowErrors(false);
    setStep(i);
  };
  const face = built ? BigInt(built.priceCents) * 10_000n : 0n;

  const submit = () =>
    run.run(async () => {
      const c = await ctx();
      const id = await createEvent(c, built!.p, d.title.trim(), metadata);
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
      toast({ text: t('Event created. Its rules are locked.', '活动已创建，规则已锁定。') });
      navigate(`/e/${id}`);
      return id;
    });

  return (
    <div className="wrap" style={{ maxWidth: 760 }}>
      <div className="page-head">
        <h1>{t('Create an event', '创建活动')}</h1>
        <p>{t('Five short steps. You choose the rules once; after that, they are locked for everyone, including you.', '五个简单步骤。规则只设定一次，之后对所有人锁定，包括你自己。')}</p>
      </div>
      <ol className="wizard__steps" aria-label={t('Steps', '步骤')}>
        {steps.map((s, i) => (
          <li key={s}>
            {i < step ? (
              <button type="button" className="done" onClick={() => goTo(i)} aria-label={t(`Back to step ${i + 1}: ${s}`, `返回第 ${i + 1} 步：${s}`)}>
                {i + 1}. {s}
              </button>
            ) : (
              <span className="wizard__step" aria-current={i === step ? 'step' : undefined}>
                {i + 1}. {s}
              </span>
            )}
          </li>
        ))}
      </ol>

      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (step < 4) next();
        }}
        noValidate
      >
        <h2 ref={stepHead} tabIndex={-1} className="pass-heading" style={{ fontSize: 'var(--fs-xl)' }}>
          <span className="sr-only">{t(`Step ${step + 1} of 5: `, `第 ${step + 1} 步，共 5 步：`)}</span>
          {steps[step]}
        </h2>
        {step === 0 && (
          <>
            <Field id="title" label={t('Event name', '活动名称')} error={err('title')}>
              <input id="title" className="input" value={d.title} onChange={(e) => set('title', e.target.value)} maxLength={96} placeholder={t('Friday Jazz at the Warehouse', '周五仓库爵士夜')} />
            </Field>
            <Field id="org" label={t('Organizer name (optional)', '主办方名称（可选）')} error={err('organizer')} hint={t('Shown on the event page next to your wallet address.', '会显示在活动页面上，旁边是你的钱包地址。')}>
              <input id="org" className="input" value={d.organizer} onChange={(e) => set('organizer', e.target.value)} maxLength={80} autoComplete="organization" />
            </Field>
            <Field id="cat" group label={t('What kind of event', '活动类型')} hint={t('This also picks sensible rules, which you can change in step 4.', '这也会预选一套合适的规则，你可以在第 4 步修改。')}>
              <div className="seg">
                {CATEGORIES.map((c) => (
                  <button type="button" key={c} aria-pressed={d.category === c} onClick={() => setCategory(c)}>
                    {{ meetup: t('Meetup', '聚会'), concert: t('Concert', '演出'), workshop: t('Workshop', '工作坊'), sports: t('Sports', '运动'), other: t('Other', '其他') }[c]}
                  </button>
                ))}
              </div>
            </Field>
            <Field id="desc" label={t('Description', '简介')} error={err('description')} hint={t('Plain text. Line breaks are kept.', '纯文本，保留换行。')}>
              <textarea id="desc" className="textarea" value={d.description} onChange={(e) => set('description', e.target.value)} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={d.online} onChange={(e) => set('online', e.target.checked)} />
              <span>
                <b>{t('Online event', '线上活动')}</b>
                <br />
                <span className="small muted">{t('Ticket holders check themselves in and then see your link.', '持票人自行签到后即可看到你的链接。')}</span>
              </span>
            </label>
            {d.online ? (
              <Field id="link" label={t('Event link (shown only after check-in)', '活动链接（签到后才显示）')} error={err('link')}>
                <input id="link" className="input" inputMode="url" value={d.link} onChange={(e) => set('link', e.target.value)} placeholder="https://" />
              </Field>
            ) : (
              <div className="grid grid--2">
                <Field id="venue" label={t('Venue', '场地')} error={err('venue')}>
                  <input id="venue" className="input" value={d.venue} onChange={(e) => set('venue', e.target.value)} />
                </Field>
                <Field id="city" label={t('City', '城市')}>
                  <input id="city" className="input" value={d.city} onChange={(e) => set('city', e.target.value)} />
                </Field>
              </div>
            )}
            <Field id="image" label={t('Poster image (optional)', '海报图片（可选）')} error={err('image')} hint={t('An https:// link. If it cannot load, FairPass draws a poster for you.', 'https:// 链接。如果无法加载，FairPass 会自动生成海报。')}>
              <input id="image" className="input" inputMode="url" value={d.image} onChange={(e) => set('image', e.target.value)} placeholder="https://" />
            </Field>
          </>
        )}

        {step === 1 && (
          <>
            <Field id="kind" group label={t('Ticket price', '票价')}>
              <div className="seg">
                <button type="button" aria-pressed={!d.free} onClick={() => set('free', false)}>
                  {t('Paid', '付费')}
                </button>
                <button type="button" aria-pressed={d.free} onClick={() => set('free', true)}>
                  {t('Free', '免费')}
                </button>
              </div>
            </Field>
            {!d.free && (
              <div className="grid grid--2">
                <Field id="price" label={t('Price per ticket', '单张票价')} error={err('price')}>
                  <div className="affix">
                    <input id="price" className="input num" inputMode="decimal" value={d.price} onChange={(e) => set('price', e.target.value)} />
                    <span className="affix__tag">{symbol}</span>
                  </div>
                </Field>
                <Field id="token" label={t('Paid in', '支付币种')} hint={TOKENS.length > 1 ? t('Stablecoins on X Layer, 1 = 1 US dollar.', 'X Layer 上的稳定币，1 = 1 美元。') : t('Test dollars with no value.', '没有价值的测试美元。')}>
                  <select id="token" className="select" value={d.token} onChange={(e) => set('token', e.target.value)}>
                    {tokens.map((tk) => (
                      <option key={tk.address} value={tk.address}>
                        {tk.symbol}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            <div className="grid grid--2">
              <Field id="capacity" label={t('How many tickets', '票数')} error={err('capacity')}>
                <input id="capacity" className="input num" inputMode="numeric" value={d.capacity} onChange={(e) => set('capacity', e.target.value)} />
              </Field>
              <Field id="wl" label={t('Max per wallet', '每个钱包上限')} error={err('walletLimit')} hint={t('0 means no limit.', '0 表示不限。')}>
                <input id="wl" className="input num" inputMode="numeric" value={d.walletLimit} onChange={(e) => set('walletLimit', e.target.value)} />
              </Field>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <p className="small muted">{t('Times are in your time zone', '时间按你所在的时区')} ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
            <div className="grid grid--2">
              <Field id="start" label={t('Starts', '开始')} error={err('start')} hint={echo(d.start)}>
                <input id="start" type="datetime-local" className="input" value={d.start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field id="end" label={t('Ends', '结束')} error={err('end')} hint={echo(d.end)}>
                <input id="end" type="datetime-local" className="input" value={d.end} onChange={(e) => set('end', e.target.value)} />
              </Field>
              <Field
                id="doors"
                label={t('Doors open', '开门')}
                error={err('doorsOpen')}
                hint={
                  <>
                    {echo(d.doorsOpen)}
                    <br />
                    {t('Tickets scan only from this time until the end.', '从这个时间到结束前可以扫码入场。')}
                  </>
                }
              >
                <input id="doors" type="datetime-local" className="input" value={d.doorsOpen} onChange={(e) => set('doorsOpen', e.target.value)} />
              </Field>
            </div>
            <div className="grid grid--2">
              <Field id="ss" label={t('Sale opens', '开售')} hint={echo(d.saleStart)}>
                <input id="ss" type="datetime-local" className="input" value={d.saleStart} onChange={(e) => set('saleStart', e.target.value)} />
              </Field>
              <Field id="se" label={t('Sale closes', '停售')} error={err('saleEnd')} hint={echo(d.saleEnd)}>
                <input id="se" type="datetime-local" className="input" value={d.saleEnd} onChange={(e) => set('saleEnd', e.target.value)} />
              </Field>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <Field
              id="preset"
              group
              label={t('Start from a preset', '从预设开始')}
              hint={
                activePreset
                  ? t('Rules below follow this preset. Change anything you like.', '下面的规则来自这个预设，可以随意修改。')
                  : t('You have customised the rules below.', '你已经自定义了下面的规则。')
              }
            >
              <div className="seg">
                {PRESET_KEYS.map((k) => (
                  <button type="button" key={k} aria-pressed={activePreset === k} onClick={() => setD((x) => ({ ...x, ...PRESETS[k].rules }))}>
                    {{ meetup: t('Meetup', '聚会'), concert: t('Concert', '演出'), workshop: t('Workshop', '工作坊') }[k]}
                  </button>
                ))}
              </div>
            </Field>
            {d.free ? (
              <p className="note">{t('Free tickets can never be resold, and there is no money to refund or pay out.', '免费票永远不能转售，也没有需要退款或结算的钱。')}</p>
            ) : (
              <>
                <Field id="cap" label={t('Resale cap', '转售上限')} hint={t('The highest price anyone can ever resell a ticket for.', '任何人转售门票的最高价格。')}>
                  <select id="cap" className="select" value={d.capCode} onChange={(e) => set('capCode', Number(e.target.value))}>
                    {CAP_OPTIONS.map((o) => {
                      const m = maxResaleCents(Number(face / 10_000n), o.code);
                      return (
                        <option key={o.code} value={o.code}>
                          {lang === 'zh' ? o.zh : o.en}
                          {m !== null ? ` (${formatAmount(BigInt(m) * 10_000n)} ${symbol})` : ''}
                        </option>
                      );
                    })}
                  </select>
                </Field>
                {d.capCode !== 0 && (
                  <div className="grid grid--2">
                    <Field id="roy" label={t('Your share of each resale', '你在每笔转售中的分成')} error={err('royaltyPct')} hint={t('0–10%. It is added to that ticket’s refund value.', '0–10%。这部分会计入该票的可退金额。')}>
                      <div className="affix">
                        <input id="roy" className="input num" inputMode="decimal" value={d.royaltyPct} onChange={(e) => set('royaltyPct', e.target.value)} />
                        <span className="affix__tag">%</span>
                      </div>
                    </Field>
                    <Field id="cut" label={t('Resale closes', '转售截止')}>
                      <select id="cut" className="select" value={d.cutoffHours} onChange={(e) => set('cutoffHours', Number(e.target.value))}>
                        {[0, 1, 2, 6, 24, 48].map((h) => (
                          <option key={h} value={h}>
                            {h === 0 ? t('At the start', '开始时') : t(`${fmtDuration(h * 3600, 'en')} before the start`, `开始前 ${fmtDuration(h * 3600, 'zh')}`)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                )}
              </>
            )}
            <label className="check">
              <input type="checkbox" checked={d.giftsAllowed} onChange={(e) => set('giftsAllowed', e.target.checked)} />
              <span>{t('Holders can give tickets to friends for free', '持票人可以免费把票送给朋友')}</span>
            </label>
            {d.free && (
              <Field id="cut2" label={t('Gifting closes', '赠送截止')}>
                <select id="cut2" className="select" value={d.cutoffHours} onChange={(e) => set('cutoffHours', Number(e.target.value))}>
                  {[0, 1, 2, 6, 24, 48].map((h) => (
                    <option key={h} value={h}>
                      {h === 0 ? t('At the start', '开始时') : t(`${fmtDuration(h * 3600, 'en')} before the start`, `开始前 ${fmtDuration(h * 3600, 'zh')}`)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!d.free && (
              <>
                <h3 style={{ fontSize: 'var(--fs-lg)', marginTop: '0.5rem' }}>{t('Refunds and your payout', '退款与结算')}</h3>
                <div className="grid grid--2">
                  <Field id="thr" label={t('Refunds open if you postpone by', '延期多少天开放退款')} error={err('thresholdDays')} hint={t('Cancelling always refunds everyone in full.', '取消活动则所有人都可全额退款。')}>
                    <select id="thr" className="select" value={d.thresholdDays} onChange={(e) => set('thresholdDays', Number(e.target.value))}>
                      {[1, 2, 3, 7, 14, 30].map((n) => (
                        <option key={n} value={n}>
                          {t(`${n}+ day${n > 1 ? 's' : ''}`, `${n} 天或以上`)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field id="hold" label={t('You get paid', '你何时收款')} hint={t('Ticket money waits in escrow until then.', '在此之前票款一直托管。')}>
                    <select id="hold" className="select" value={d.holdHours} onChange={(e) => set('holdHours', Number(e.target.value))}>
                      {[1, 6, 24, 48, 72, 168, 336, 720].map((h) => (
                        <option key={h} value={h}>
                          {t(`${fmtDuration(h * 3600, 'en')} after the end`, `结束后 ${fmtDuration(h * 3600, 'zh')}`)}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field id="att" label={t('Full payout only if at least', '全额结算的到场要求')} hint={t('If fewer people get in, you are paid for the used tickets and everyone else can refund.', '如果入场人数不足，你只拿到已入场票的钱，其余持票人可退款。')}>
                  <select id="att" className="select" value={d.attendCode} onChange={(e) => set('attendCode', Number(e.target.value))}>
                    {ATTEND_OPTIONS.map((o) => (
                      <option key={o.code} value={o.code}>
                        {lang === 'zh' ? o.zh : o.en}
                      </option>
                    ))}
                  </select>
                </Field>
                <label className="check">
                  <input type="checkbox" checked={d.voluntary} onChange={(e) => set('voluntary', e.target.checked)} />
                  <span>{t('Allow change-of-mind refunds', '允许无理由退款')}</span>
                </label>
                {d.voluntary && (
                  <Field id="vol" label={t('Until', '截止到')} error={err('voluntaryDaysBefore')}>
                    <select id="vol" className="select" value={d.voluntaryDaysBefore} onChange={(e) => set('voluntaryDaysBefore', Number(e.target.value))}>
                      {[1, 2, 3, 7, 14].map((n) => (
                        <option key={n} value={n}>
                          {t(`${n} day${n > 1 ? 's' : ''} before the start`, `开始前 ${n} 天`)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}
          </>
        )}

        {step === 4 && rulesLike && built && (
          <>
            <div>
              <h3 style={{ fontSize: 'var(--fs-2xl)' }}>{d.title}</h3>
              {d.organizer.trim() && (
                <p className="small">
                  {t('By', '主办方：')} {d.organizer.trim()}
                </p>
              )}
              <p className="small muted">{d.online ? t('Online', '线上') : [d.venue, d.city].filter(Boolean).join(', ')}</p>
            </div>
            <dl className="kv kv--stack">
              <dt>{t('Starts', '开始')}</dt>
              <dd>{fmtDateTime(built.p.start, lang)}</dd>
              <dt>{t('Ends', '结束')}</dt>
              <dd>{fmtDateTime(built.p.end, lang)}</dd>
              <dt>{d.online ? t('Check-in opens', '签到开放') : t('Doors open', '开门')}</dt>
              <dd>{fmtDateTime(built.p.doorsOpen, lang)}</dd>
              <dt>{t('On sale', '售票时间')}</dt>
              <dd>
                {fmtDateTime(built.p.saleStart, lang)} – {fmtDateTime(built.p.saleEnd, lang)}
              </dd>
              <dt>{t('Tickets', '门票')}</dt>
              <dd>
                {d.free ? t(`${built.p.capacity} free tickets`, `${built.p.capacity} 张免费票`) : t(`${built.p.capacity} × ${formatAmount(built.p.price)} ${symbol}`, `${built.p.capacity} 张 × ${formatAmount(built.p.price)} ${symbol}`)}
              </dd>
            </dl>
            {!d.free && (
              <div className="receipt" aria-label={t('Your payout if every ticket sells', '全部售出时的结算')}>
                <div>
                  <span>{t(`If all ${built.p.capacity} tickets sell`, `如果 ${built.p.capacity} 张全部售出`)}</span>
                  <span>
                    {formatAmount(built.p.price * BigInt(built.p.capacity))} {symbol}
                  </span>
                </div>
                <div className="muted">
                  <span>{t('FairPass fee (1% of your payout)', 'FairPass 手续费（结算款的 1%）')}</span>
                  <span>
                    −{formatAmount((built.p.price * BigInt(built.p.capacity) * 100n) / 10_000n)} {symbol}
                  </span>
                </div>
                <div className="total">
                  <span>{t('You receive', '你将收到')}</span>
                  <span>
                    {formatAmount(built.p.price * BigInt(built.p.capacity) - (built.p.price * BigInt(built.p.capacity) * 100n) / 10_000n)} {symbol}
                  </span>
                </div>
                <p className="xs muted">
                  {t(
                    `Paid ${fmtDuration(built.p.holdSecs, 'en')} after the event ends, for tickets that were not refunded. Buyers pay no fees.`,
                    `活动结束 ${fmtDuration(built.p.holdSecs, 'zh')}后结算，不含已退款的票。买家不付任何手续费。`,
                  )}
                </p>
              </div>
            )}
            <EnforcedBy />
            <RuleGroups lines={describeRules(rulesLike, symbol, lang)} />
            <div className="lockbox">
              <h3 className="row">
                <ILock width={26} height={26} /> {t('These rules lock forever.', '这些规则将永久锁定。')}
              </h3>
              <p>{t('Not even you can change them later. You can still edit the description, add door staff, postpone (which may open refunds) or cancel (which refunds everyone).', '之后连你自己也改不了。你仍可以修改简介、添加检票设备、延期（可能开放退款）或取消（所有人退款）。')}</p>
              <label className="check">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>{t('I understand these rules can never be changed.', '我明白这些规则永远无法更改。')}</span>
              </label>
            </div>
            {dryRun.data && <ErrorNote text={dryRun.data} />}
            {isConnected && okb.data === 0n && (
              <p className="note note--warn">
                {t('Creating an event costs a tiny bit of OKB gas, and this wallet has none.', '创建活动需要极少量 OKB gas，而这个钱包里没有 OKB。')}
                {IS_LOCAL && t(' Fund the dev wallet from the wallet menu.', ' 可在钱包菜单中给开发钱包充值。')}
              </p>
            )}
          </>
        )}

        {showErrors && errorKeys.length > 0 && (
          <p className="note note--stop" role="alert">
            {errorKeys.length === 1
              ? t('One thing needs fixing before the next step. It is marked above.', '进入下一步前有 1 处需要修改，已在上方标出。')
              : t(`${errorKeys.length} things need fixing before the next step. They are marked above.`, `进入下一步前有 ${errorKeys.length} 处需要修改，已在上方标出。`)}
          </p>
        )}
        <div className="wizard__foot">
          {step > 0 ? (
            <button type="button" className="btn" onClick={() => setStep((s) => s - 1)}>
              {t('Back', '上一步')}
            </button>
          ) : (
            <span />
          )}
          {step < 4 ? (
            <button type="submit" className="btn btn--ink">
              {t('Next', '下一步')}
            </button>
          ) : !isConnected ? (
            <button type="button" className="btn btn--primary" onClick={connect.open}>
              {t('Connect a wallet to create', '连接钱包以创建')}
            </button>
          ) : (
            <button type="button" className="btn btn--primary" disabled={!agree || run.busy || !!dryRun.data} onClick={submit}>
              {t('Lock the rules and create', '锁定规则并创建')}
            </button>
          )}
        </div>
        {run.busy && <Working>{t('Confirm in your wallet. This costs a tiny bit of OKB gas…', '请在钱包中确认。这需要极少量 OKB gas…')}</Working>}
        <ErrorNote text={run.error} />
      </form>
      <p className="small muted" style={{ marginTop: '1rem' }}>
        {t('Already organizing?', '已经在办活动了？')} <a href={href('/org')}>{t('Open your dashboard', '打开管理台')}</a>
      </p>
      {connect.sheet}
    </div>
  );
}

/** Puts aria-describedby / aria-invalid on the control whose id matches, wherever it is nested. */
function withAria(node: ReactNode, id: string, describedBy: string | undefined, invalid: boolean): ReactNode {
  return Children.map(node, (c) => {
    if (!isValidElement(c)) return c;
    const props = c.props as { id?: string; children?: ReactNode };
    if (props.id === id) return cloneElement(c, { 'aria-describedby': describedBy, 'aria-invalid': invalid || undefined } as Record<string, unknown>);
    if (props.children !== undefined) return cloneElement(c, undefined, withAria(props.children, id, describedBy, invalid));
    return c;
  });
}

/**
 * A labelled form field. `group` renders a fieldset + legend, for segmented buttons. The hint and
 * the error are tied to the control with aria-describedby; errors are announced once, by the
 * summary under the form, not per field.
 */
function Field({ id, label, hint, error, group, children }: { id: string; label: string; hint?: ReactNode; error?: string; group?: boolean; children: ReactNode }) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(' ') || undefined;
  const body = (
    <>
      {group ? children : withAria(children, id, describedBy, !!error)}
      {error && (
        <span className="err" id={errId}>
          {error}
        </span>
      )}
      {hint && (
        <span className="hint" id={hintId}>
          {hint}
        </span>
      )}
    </>
  );
  return group ? (
    <fieldset className="field" aria-describedby={describedBy}>
      <legend>{label}</legend>
      {body}
    </fieldset>
  ) : (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {body}
    </div>
  );
}

