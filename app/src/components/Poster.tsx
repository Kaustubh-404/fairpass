import { useState } from 'react';
import type { EventData } from '../lib/data';
import { dateParts } from '../lib/format';
import { useLang } from '../i18n';

/** Event image if one loads (https only); otherwise generated gig-poster art. Images are optional:
 *  on DeWEB the CSP blocks external images, so the generated art is the norm there. */
export function Poster({ ev }: { ev: EventData }) {
  const { lang } = useLang();
  const [failed, setFailed] = useState(false);
  const d = dateParts(ev.schedule.start, lang);
  const cat = ev.meta.category ?? 'other';
  const showImg = ev.meta.image && !failed;
  return (
    <div className={`poster cat-${cat}${showImg ? '' : ' poster--art'}`}>
      {showImg ? (
        <img src={ev.meta.image} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <div className="poster__art" aria-hidden="true">
          <div className="poster__date">
            {d.day} {d.month}
          </div>
          <div className="poster__title">{ev.title}</div>
        </div>
      )}
    </div>
  );
}
