import { memo, type CSSProperties } from 'react';
import type { Cover, CoverText } from './briefCovers';
import type { CoverPalette } from './coverPalette';
import { hanText } from './han';
import { tr, useLang, useT, type Lang } from '../i18n';
import { said } from './activity';

/** A cover's words in the interface language (its own words are msgids; the conversation's stay as written). */
const text = (value: CoverText, lang: Lang) => (typeof value === 'string' ? value : said(value, lang));

/** Board .chead.mini .cw: 48 × 18, radius 4. */
export const THUMB = { w: 48, h: 18 } as const;

function IslandMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <rect x="1.5" y="3.5" width="9" height="5" rx="2.5" />
    </svg>
  );
}

export const CoverHead = memo(function CoverHead({ cover, palette, width, full }: {
  cover: Cover; palette: CoverPalette; width: number; full: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const fam = palette[cover.family];
  const b = cover.body;
  const title = text(cover.title, lang), step = text(cover.step, lang);
  // The tag stays an English id on the element (data-cover-tag, data-kind); its words come from the dictionary.
  const tag = tr(`tag|${cover.tag}`, undefined, lang);
  const label = lang === 'en' ? `${cover.tag.toLowerCase()}: ${title}${b.kind === 'ask' ? `, ${b.what}` : ''}`
    : `${tag}：${title}${b.kind === 'ask' && b.what ? `，${b.what}` : ''}`;
  const scale = THUMB.w / Math.max(1, width);
  const style = { width, background: fam.bg, color: fam.ink, '--cv-ink': fam.ink,
    transform: full ? 'none' : `scale(${scale.toFixed(4)})` } as CSSProperties;
  return (
    <div className={`oc-chead ${full ? 'full' : 'mini'}`} data-brief-cover={cover.id} data-current={full}
      data-family={cover.family} data-cover-tag={cover.tag} data-kind={b.kind === 'ask' ? cover.tag.toLowerCase() : undefined}>
      <div className="oc-cw" data-smear="solid">
        <div className={`oc-cover k-${cover.family}`} style={style} role="img"
          aria-label={label}>
          <div className="oc-cv-tag">{tag}</div>
          {title && <div className="oc-cv-k">{hanText(title)}</div>}
          {b.kind === 'kv' && (
            <div className="oc-cv-kv">
              {b.rows.map((r, i) => <div key={i} className="oc-cv-row"><i>{hanText(r.k)}</i><b>{hanText(r.v)}</b></div>)}
            </div>
          )}
          {b.kind === 'big' && <>
            <div className={`oc-cv-big${b.big.length > 14 ? ' long' : ''}`}>{b.big}{b.sub && <span> {b.sub}</span>}</div>
            {b.lines.map((l, i) => <div key={i} className="oc-cv-sm">{hanText(text(l, lang))}</div>)}
          </>}
          {b.kind === 'mono' && <div className="oc-cv-mono">{b.lines.map((l, i) => <div key={i}>{l}</div>)}</div>}
          {b.kind === 'diff' && <>
            <div className="oc-cv-pills">
              <span className="oc-cv-pill" style={{ background: palette.pills.ok.bg, color: palette.pills.ok.ink }}>+{b.added}</span>
              <span className="oc-cv-pill" style={{ background: palette.pills.err.bg, color: palette.pills.err.ink }}>−{b.removed}</span>
            </div>
            <div className="oc-cv-k oc-cv-under">{text(b.note, lang)}</div>
          </>}
          {b.kind === 'ask' && <>
            {b.what && <div className={b.mono ? 'oc-cv-mono oc-cv-what' : 'oc-cv-what'}>{hanText(b.what)}</div>}
            {b.pending && <div className="oc-cv-hand"><IslandMark />{t('Handle it in the island')}</div>}
          </>}
        </div>
      </div>
      <div className="oc-cstep" data-smear="ink" aria-hidden={full}>{hanText(step)}</div>
    </div>
  );
});
