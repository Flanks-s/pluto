// A code block the Codex way: ONE panel per block, a header with the language and a Copy button, code in
// Cascadia Mono with token colours. No per-line backgrounds (U22, U25: those looked like a selection).
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { highlight } from './highlight';
import { useT } from '../i18n';
import { CheckIcon, CopyIcon } from './icons';

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Copy button with a short "Copied" confirmation; used by code blocks and command output. */
export function CopyButton({ text, label, className = '' }: { text: string; label?: string; className?: string }) {
  const t = useT();
  const shown = (done: boolean) => (done ? t('Copied') : label ?? t('Copy'));
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button
      type="button"
      className={`oc-copy ${copied ? 'done' : ''} ${className}`}
      aria-label={shown(copied)}
      onClick={async e => {
        e.stopPropagation();
        const ok = await copyToClipboard(text);
        if (!ok) return;
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      <span>{shown(copied)}</span>
    </button>
  );
}

export const CodeBlock = memo(function CodeBlock({ lang, code, copyText }: { lang?: string; code: string; copyText: string }) {
  const t = useT();
  const spans = useMemo(() => highlight(code, lang), [code, lang]);
  return (
    <div className="oc-code">
      <div className="oc-code-head">
        <span className="oc-code-lang">{lang || t('text')}</span>
        <CopyButton text={copyText} />
      </div>
      <pre className="oc-code-body"><code>{spans.map((s, i) => (s.k ? <span key={i} className={`hl-${s.k}`}>{s.t}</span> : s.t))}</code></pre>
    </div>
  );
});
