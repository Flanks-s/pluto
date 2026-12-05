import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { RequestRecord } from '../store/requestRecords';
import { tr, useLang, useT } from '../i18n';
import { hanText } from './han';
import { requestResult } from './activity';
import './requestRecord.css';

/** The disclosure opens the record for reading. Request actions live on the conversation's island. */
export function RequestRecordRow({ record }: { record: RequestRecord }) {
  const { requestKind, detail, result } = record.meta;
  const reduce = useReducedMotion();
  const t = useT();
  const lang = useLang();
  // The stored result stays English (other surfaces and checks read it); shown in the interface language.
  const shown = result ? requestResult(result, lang) : undefined;
  const fade = { opacity: 0, y: reduce ? 0 : 2 };
  return (
    <details className="oc-request-record" data-request={record.id} data-kind={requestKind}>
      <summary>
        <span className="oc-request-mark" aria-label={requestKind === 'approval' ? t('Approval') : t('Question')}>
          {requestKind === 'approval' ? '!' : '?'}
        </span>
        {/* A command or the model's question as it is; our fallback titles ("Allow this request?") in the language shown. */}
        <span className="oc-request-text">{hanText(tr(record.text, undefined, lang))}</span>
        <span className="oc-request-status" role="status">
          <AnimatePresence initial={false}>
            <motion.span key={result ?? 'pending'} className={result ? '' : 'pending'} title={shown}
              initial={fade} animate={{ opacity: 1, y: 0 }} exit={fade}
              transition={{ duration: reduce ? 0 : 0.18, ease: 'easeOut' }}>
              {shown ?? t('Waiting for you')}
            </motion.span>
          </AnimatePresence>
        </span>
      </summary>
      {detail && <div className="oc-request-detail">{hanText(detail)}</div>}
    </details>
  );
}
