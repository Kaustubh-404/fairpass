// Organizer-supplied event metadata (the JSON string stored with each event). Untrusted: every field
// is coerced and length-capped here, so the app, the relayer and the agent connector read it alike.
import { isVenueKind, type FilmInfo, type Kind, type VenueInfo } from './venues.ts';

export type Category = 'meetup' | 'concert' | 'workshop' | 'sports' | 'other';
export const CATEGORIES: Category[] = ['meetup', 'concert', 'workshop', 'sports', 'other'];

export interface EventMeta {
  description: string;
  /** Where: a venue name or address (free text). */
  venue: string;
  city?: string;
  online?: boolean;
  link?: string;
  image?: string;
  category?: Category;
  lang?: 'en' | 'zh';
  /** Optional display name the organizer typed. Plain metadata: the address is the real identity. */
  organizer?: string;
  /** 'event' (default) or a bookable venue slot: 'dining', 'play', 'movie'. */
  kind: Kind;
  /** For venue slots: the venue this slot belongs to. */
  place?: VenueInfo;
  /** For screenings: the film. */
  film?: FilmInfo;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const httpsUrl = (v: unknown) => {
  const s = str(v, 512).trim();
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};
const obj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const id = (v: unknown) => {
  const s = str(v, 40);
  return /^[a-z0-9-]{1,40}$/.test(s) ? s : '';
};
const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);
const tags = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6).map((x) => x.slice(0, 24).trim()).filter(Boolean) : undefined;

function parsePlace(v: unknown): VenueInfo | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const pid = id(o.id);
  const name = str(o.name, 80).trim();
  if (!pid || !name) return undefined;
  return {
    id: pid,
    name,
    area: str(o.area, 80).trim() || undefined,
    tags: tags(o.tags),
    costForTwo: num(o.costForTwo, 1_000_000),
    depositOffBill: o.depositOffBill === true,
    about: str(o.about, 600).trim() || undefined,
  };
}

function parseFilm(v: unknown): FilmInfo | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const fid = id(o.id);
  const title = str(o.title, 80).trim();
  if (!fid || !title) return undefined;
  return {
    id: fid,
    title,
    lang: str(o.lang, 24).trim(),
    cert: str(o.cert, 8).trim(),
    mins: num(o.mins, 600) ?? 0,
    genre: str(o.genre, 40).trim() || undefined,
    format: str(o.format, 16).trim() || undefined,
    sample: o.sample === true,
  };
}

export function parseMeta(raw: string): EventMeta {
  let j: Record<string, unknown> = {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) j = v as Record<string, unknown>;
  } catch {
    /* not JSON: treat the whole string as a description */
    return { description: str(raw, 4096), venue: '', kind: 'event' };
  }
  const cat = str(j.category, 16) as Category;
  const place = parsePlace(j.place);
  const film = parseFilm(j.film);
  // A venue kind needs its venue (and a screening its film); otherwise it reads as a plain event.
  let kind: Kind = isVenueKind(j.kind) && place ? j.kind : 'event';
  if (kind === 'movie' && !film) kind = 'event';
  return {
    description: str(j.description, 4096),
    venue: str(j.venue, 160),
    city: str(j.city, 80) || undefined,
    online: j.online === true,
    link: httpsUrl(j.link),
    image: httpsUrl(j.image),
    category: CATEGORIES.includes(cat) ? cat : undefined,
    lang: j.lang === 'zh' ? 'zh' : j.lang === 'en' ? 'en' : undefined,
    organizer: str(j.organizer, 80).trim() || undefined,
    kind,
    place: kind === 'event' ? undefined : place,
    film: kind === 'movie' ? film : undefined,
  };
}

/** The compact metadata JSON of a venue slot (copied into every slot, so kept short). */
export function slotMetadata(m: { kind: Exclude<Kind, 'event'>; place: VenueInfo; city?: string; film?: FilmInfo; lang?: 'en' | 'zh'; organizer?: string }): string {
  const place: Record<string, unknown> = { id: m.place.id, name: m.place.name };
  if (m.place.area) place.area = m.place.area;
  if (m.place.tags?.length) place.tags = m.place.tags;
  if (m.place.costForTwo) place.costForTwo = m.place.costForTwo;
  if (m.place.depositOffBill) place.depositOffBill = true;
  if (m.place.about) place.about = m.place.about;
  const out: Record<string, unknown> = { kind: m.kind, place, venue: [m.place.name, m.place.area].filter(Boolean).join(', ') };
  if (m.city) out.city = m.city;
  if (m.film) out.film = m.film;
  if (m.lang) out.lang = m.lang;
  if (m.organizer) out.organizer = m.organizer;
  out.category = m.kind === 'play' ? 'sports' : 'other';
  return JSON.stringify(out);
}
