// Settings that act through CSS: written as custom properties on <html>, read by the transcript and brief CSS.
// The window theme, Light / Dark / Auto, glass, accent and the code theme are the theme layer's (src/theme/apply.ts).
import { useEffect, useLayoutEffect } from 'react';
import { useOC } from '../store';
import { CODE_FONTS, CODE_SIZES, TEXT_SIZES } from './catalog';
import { DEFAULT_SETTINGS } from '../store/slices/settings';
import { installTheme } from '../theme/apply';
import './textSize.css';

export function useSettingsEffects() {
  const textSize = useOC(s => s.settings.textSize);
  const codeSize = useOC(s => s.settings.codeSize);
  const codeFont = useOC(s => s.settings.codeFont);
  useEffect(() => {
    const root = document.documentElement.style;
    const t = TEXT_SIZES.find(x => x.id === textSize) ?? TEXT_SIZES[1];
    root.setProperty('--oc-tr-size', `${t.body}px`);
    root.setProperty('--oc-tr-lh', `${t.lh}px`);
    root.setProperty('--oc-brief-size', `${t.brief}px`);
    root.setProperty('--oc-brief-lh', `${t.briefLh}px`);
    // Peek's body is the brief's at Peek's own lyric size (18 / 23 at Default, S3002-02 dock.css), scaled like the brief.
    root.setProperty('--oc-peek-size', `${+(t.brief * 0.9).toFixed(3)}px`);
    root.setProperty('--oc-peek-lh', `${+(t.briefLh * 23 / 26).toFixed(3)}px`);
  }, [textSize]);
  useEffect(() => {
    const root = document.documentElement.style;
    const size = CODE_SIZES.includes(codeSize) ? codeSize : DEFAULT_SETTINGS.codeSize;
    root.setProperty('--oc-code-size', `${size}px`);
    root.setProperty('--oc-code-lh', `${Math.round(size * 1.5)}px`);
  }, [codeSize]);
  useEffect(() => {
    const root = document.documentElement.style;
    const font = CODE_FONTS.find(f => f.id === codeFont)?.css;
    if (font) root.setProperty('--ocs-code-font', font);
    else root.removeProperty('--ocs-code-font');
  }, [codeFont]);
  // Before the first paint, so a stored theme never flashes the default.
  useLayoutEffect(() => installTheme(), []);
}
