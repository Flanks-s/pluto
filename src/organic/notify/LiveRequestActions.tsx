import { useLayoutEffect, useRef, useState } from 'react';
import { approvalChoices, coreQuestions, questionAnswer, requestThread } from '../../core/requests';
import { readOnlyThread } from '../../core/controls';
import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { tr, useT } from '../../i18n';

export function LiveRequestActions({ conv, id }: { conv: ConvId; id?: string }) {
  const t = useT();
  const readOnly = useOC(s => readOnlyThread(s, conv));
  const connected = useOC(s => s.core?.status === 'connected');
  const pending = useOC(s => s.core?.pendingApprovals?.find(a => a.approvalId === id && requestThread(a) === conv));
  const lastRequest = useRef(pending);
  if (pending) lastRequest.current = pending;
  const request = pending ?? lastRequest.current;
  const status = useOC(s => s.coreWrites[conv]?.response);
  const [editing, setEditing] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const firstInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (editing) firstInput.current?.focus({ preventScroll: true }); }, [editing]);
  if (readOnly) return <div className="l4n-buttons"><span>{t('Waiting · read-only mode')}</span></div>;
  if (!request || !id) return null;
  if (status?.id === id) return <div className="l4n-buttons" role="status">
    {status.state === 'unknown' ? t('Response outcome unknown')
      : status.state === 'delivered' ? t('Waiting for Core…') : t('Sending response…')}
  </div>;

  const submit = (answer: object | undefined, trusted: boolean) => {
    if (pending && connected && answer && trusted) oc().coreActions?.respond(conv, id, answer);
  };
  const questions = coreQuestions(request);
  if (!questions.length) {
    const choices = approvalChoices(request);
    return <div className="l4n-buttons">
      {choices.length ? choices.map(choice => <button key={JSON.stringify(choice.answer)} type="button"
        className={`l4n-b${choice.shortcut === 'run' ? ' l4n-go' : ''}`} disabled={!connected}
        onClick={e => submit(choice.answer, e.isTrusted)}>{choice.l10n ? tr(choice.l10n.msg, choice.l10n.vars) : tr(choice.label)}</button>)
        : <span>{t('Response unavailable')}</span>}
    </div>;
  }
  const q = questions[0];
  if (!editing && questions.length === 1 && q.options.length === 2 && !q.secret) return <div className="l4n-buttons">
    {q.options.map(option => <button key={option.label} type="button" className="l4n-b" disabled={!connected}
      onClick={e => submit(questionAnswer(request, { [q.id]: option.label }), e.isTrusted)}>{option.label}</button>)}
    <button type="button" className="l4n-b" onClick={() => setEditing(true)}>{t('Other')}</button>
  </div>;
  if (!editing) return <div className="l4n-buttons">
    <button type="button" className="l4n-b" onClick={() => setEditing(true)}>{t('Answer question')}</button>
  </div>;
  const answer = Object.values(answers).some(value => value.trim()) ?
    questionAnswer(request, Object.fromEntries(Object.entries(answers).filter(([, value]) => value.trim()))) : undefined;
  return <form className="l4n-answer" data-island-answer onSubmit={e => {
    e.preventDefault();
    submit(answer, e.isTrusted);
  }} onKeyDown={e => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.stopPropagation();
      setEditing(false);
    }
  }}>
    {questions.map((question, i) => <fieldset key={question.id} className="l4n-live-question">
      <legend>{question.prompt}</legend>
      {question.options.map(option => <button key={option.label} type="button" className="l4n-b"
        aria-pressed={answers[question.id] === option.label} title={option.detail}
        onClick={() => setAnswers(current => ({ ...current, [question.id]: option.label }))}>{option.label}</button>)}
      <input ref={i === 0 ? firstInput : undefined} type={question.secret ? 'password' : 'text'} aria-label={question.prompt} placeholder={t('Your answer')}
        value={answers[question.id] ?? ''} onChange={e => setAnswers(current => ({ ...current, [question.id]: e.target.value }))} />
    </fieldset>)}
    <button type="submit" className="l4n-b l4n-go" disabled={!connected || !answer}>{t('Send')}</button>
  </form>;
}
