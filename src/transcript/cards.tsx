// The cards that wait for the user, at the end of the transcript (in the flow, so they never cover text: M28).
// Approval: Run / Deny / Cancel, each wired to the store (M04), labels laid out by flex so they sit centred (M27).
// Question: one question at a time, options, a free-text row whose button reads Skip while the text is empty.
import { memo, useRef, useState } from 'react';
import { useOC } from '../store';
import { tr, useLang, useT } from '../i18n';
import type { ConvId, Question } from '../store/types';
import { hanText } from './han';
import { HandIcon, QuestionIcon } from './icons';

export const ApprovalCard = memo(function ApprovalCard({ conv }: { conv: ConvId }) {
  const ap = useOC(s => s.conversations[conv]?.pending?.approval);
  const readOnly = useOC(s => s.source === 'live-core');
  const respond = useOC(s => s.respondApproval);
  const t = useT();
  const lang = useLang();
  if (!ap) return null;
  // Our fallback titles (core/normalize.ts "Allow this request?", "Apply these changes?") in the interface language;
  // a title Core sends shows as it is.
  const title = tr(ap.title, undefined, lang);
  return (
    <div className="oc-card oc-approval" role="group" aria-label={title}>
      <div className="oc-card-head">
        <span className="oc-card-ic warn"><HandIcon /></span>
        <span className="oc-card-title">{title}</span>
      </div>
      {ap.reason && <div className="oc-card-sub">{ap.reason}</div>}
      <pre className="oc-card-cmd"><span className="oc-shell-prompt">$ </span>{ap.command}</pre>
      {readOnly ? <div className="oc-card-sub">{t('Waiting · read-only mode')}</div> : <div className="oc-card-actions">
        <button type="button" className="oc-btn ghost" onClick={() => respond(conv, 'cancel')} title={t('Stop this turn')}>{t('Cancel')}</button>
        <button type="button" className="oc-btn" onClick={() => respond(conv, 'deny')} title={t("Don't run it; Codex continues")}>{t('Deny')}</button>
        <button type="button" className="oc-btn primary" onClick={() => respond(conv, 'run')}>{t('Run')}</button>
      </div>}
    </div>
  );
});

function QuestionBody({ conv, q }: { conv: ConvId; q: Question }) {
  const readOnly = useOC(s => s.source === 'live-core');
  const answer = useOC(s => s.answerQuestion);
  const skip = useOC(s => s.skipQuestion);
  const t = useT();
  const lang = useLang();
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const empty = text.trim() === '';
  const submit = () => (empty ? skip(conv) : answer(conv, text));
  // The prompt is the model's; our fallback ("Request for input", core/normalize.ts) in the interface language.
  const prompt = tr(q.prompt, undefined, lang);
  return (
    <div className="oc-card oc-question" role="group" aria-label={prompt}>
      <div className="oc-card-head">
        <span className="oc-card-ic ask"><QuestionIcon /></span>
        <span className="oc-card-kicker">{q.header ?? t('Question')}</span>
        {q.of && q.of.total > 1 && <span className="oc-card-count">{t('{index} of {total}', { index: q.of.index, total: q.of.total })}</span>}
      </div>
      <div className="oc-card-title oc-q-prompt">{hanText(prompt)}</div>
      <div className="oc-q-options">
        {q.options.map((o, i) => (
          <button key={o.label} type="button" className="oc-q-opt" disabled={readOnly} onClick={() => answer(conv, o.label)}>
            <span className="oc-q-num">{i + 1}</span>
            <span className="oc-q-text">
              <span className="oc-q-label">{o.label}</span>
              {o.detail && <span className="oc-q-detail">{o.detail}</span>}
            </span>
          </button>
        ))}
      </div>
      {readOnly ? <div className="oc-card-sub">{t('Waiting · read-only mode')}</div> : <div className="oc-q-free">
        <input
          ref={input}
          className="oc-q-input"
          value={text}
          placeholder={t('Something else…')}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!empty) submit(); }
          }}
        />
        {/* One button, fixed width: the label changes, nothing moves or overlaps (M28). */}
        <button type="button" className={`oc-btn ${empty ? '' : 'primary'} oc-q-go`} onClick={submit}>{empty ? t('Skip') : t('Send')}</button>
      </div>}
    </div>
  );
}

export const QuestionCard = memo(function QuestionCard({ conv }: { conv: ConvId }) {
  const q = useOC(s => s.conversations[conv]?.pending?.question);
  // A new question gets a fresh card (and an empty free-text row).
  return q ? <QuestionBody key={q.id} conv={conv} q={q} /> : null;
});
