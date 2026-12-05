import { array, record, str } from './normalize.ts';
import type { CoreApproval } from './wire.ts';

/** `label`: English (a msgid where it is fixed; the island looks it up). `l10n`: S0201-14, a label with a value, as its
 *  msgid and values (core/normalize.ts `L10nText`) for the island to show in the interface language. */
export interface CoreDecision { label: string; answer: object; shortcut?: 'run' | 'deny' | 'cancel';
  l10n?: { msg: string; vars?: Record<string, string> } }

export function approvalChoices(approval: CoreApproval): CoreDecision[] {
  const { method, params: raw } = record(approval.request);
  const params = record(raw);
  if (method === 'item/permissions/requestApproval') {
    return [
      { label: 'Deny', shortcut: 'deny', answer: { permissions: {}, scope: 'turn' } },
      { label: 'Allow', shortcut: 'run', answer: { permissions: record(params.permissions), scope: 'turn' } },
    ];
  }
  if (method === 'elicitation/create') {
    const choices: CoreDecision[] = [{ label: 'Deny', shortcut: 'deny', answer: { action: 'decline', content: null } }];
    const schema = record(params.requestedSchema);
    if (Object.keys(schema).every(key => ['type', 'properties', 'required', 'additionalProperties', '$schema', 'title', 'description'].includes(key)) &&
        (!schema.type || schema.type === 'object') && !array(schema.required).length) {
      choices.push({ label: 'Allow', shortcut: 'run', answer: { action: 'accept', content: {} } });
    }
    return choices;
  }
  if (method !== 'item/commandExecution/requestApproval' && method !== 'item/fileChange/requestApproval') return [];
  const offered = Array.isArray(params.availableDecisions) ? params.availableDecisions : ['cancel', 'decline', 'accept'];
  return offered.flatMap<CoreDecision>(decision => {
    const option = record(decision);
    if (decision === 'accept') return [{ label: method === 'item/commandExecution/requestApproval' ? 'Run' : 'Allow', shortcut: 'run', answer: { decision } }];
    if (decision === 'decline') return [{ label: 'Deny', shortcut: 'deny', answer: { decision } }];
    if (decision === 'cancel') return [{ label: 'Cancel', shortcut: 'cancel', answer: { decision } }];
    if (decision === 'acceptForSession') return [{ label: 'Allow for session', answer: { decision } }];
    if (option.acceptWithExecpolicyAmendment) return [{ label: 'Allow and update command policy', answer: { decision } }];
    if (option.applyNetworkPolicyAmendment) {
      const amendment = record(record(option.applyNetworkPolicyAmendment).network_policy_amendment);
      const deny = amendment.action === 'deny', host = str(amendment.host);
      return [{ label: `${deny ? 'Deny' : 'Allow'} network access for ${host ?? 'this host'}`, answer: { decision },
        l10n: host ? { msg: deny ? 'Deny network access for {host}' : 'Allow network access for {host}', vars: { host } }
          : { msg: deny ? 'Deny network access for this host' : 'Allow network access for this host' } }];
    }
    return [];
  });
}

export function coreQuestions(approval: CoreApproval) {
  const request = record(approval.request);
  if (request.method !== 'item/tool/requestUserInput') return [];
  return array(record(request.params).questions).map(record).flatMap(q => typeof q.id === 'string' ? [{
    id: q.id, header: str(q.header), prompt: str(q.question) ?? 'Request for input', secret: q.isSecret === true,
    options: array(q.options).map(record).flatMap(o => typeof o.label === 'string' ?
      [{ label: o.label, detail: str(o.description) }] : []),
  }] : []);
}

export function questionAnswer(approval: CoreApproval, answers: Record<string, string>) {
  const ids = new Set(coreQuestions(approval).map(q => q.id));
  const valid = Object.entries(answers).filter(([id, text]) => ids.has(id) && text.trim());
  if (!ids.size || valid.length !== Object.keys(answers).length) return undefined;
  return { answers: Object.fromEntries(valid.map(([id, text]) => [id, { answers: [text.trim()] }])) };
}

export function requestThread(approval: CoreApproval) {
  return approval.threadId ?? str(record(record(approval.request).params).threadId);
}
