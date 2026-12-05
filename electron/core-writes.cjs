'use strict';

const { appendFileSync, mkdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { CoreError } = require('./core-transport.cjs');

const testModel = 'gpt-6.1-terra';
const writeFields = new Map([
  ['thread/start', ['model', 'config', 'cwd', 'approvalPolicy', 'approvalsReviewer', 'sandbox', 'inheritPermissions']],
  ['thread/archive', ['threadId']],
  ['thread/unarchive', ['threadId']],
  ['thread/readState/update', ['threadId', 'operation', 'expectedRevision']],
  ['thread/name/set', ['threadId', 'name']],
  ['turn/start', ['threadId', 'input', 'clientUserMessageId', 'model', 'effort', 'serviceTierForTurn', 'cyberAccessProgram',
    'approvalPolicy', 'approvalsReviewer', 'sandboxPolicy']],
  ['turn/steer', ['threadId', 'input', 'clientUserMessageId', 'expectedTurnId']],
  ['turn/interrupt', ['threadId', 'turnId']],
]);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.length > 0;
const refusal = (code, message) => new CoreError(message, { code, requestSent: false });
const quota = /usage[_ ]?limit[_ ]?(?:reached|exceeded)|insufficient[_ ]quota|quota[_ ](?:exceeded|exhausted)|out of credits|hit your usage limit|usage limit (?:has been )?reached/i;

function validPermissions(p, rpc) {
  if (rpc === 'thread/start') {
    if (p.sandbox === undefined) return true;
    return ['read-only', 'workspace-write', 'danger-full-access'].includes(p.sandbox) &&
      validReviewer(p, p.sandbox === 'danger-full-access', p.sandbox === 'workspace-write');
  }
  const sandbox = p.sandboxPolicy;
  if (sandbox === undefined) return p.approvalPolicy === undefined && p.approvalsReviewer === undefined;
  if (!object(sandbox) || !validReviewer(p, sandbox.type === 'dangerFullAccess', sandbox.type === 'workspaceWrite')) return false;
  if (sandbox.type === 'dangerFullAccess') return Object.keys(sandbox).length === 1;
  if (sandbox.type === 'readOnly') return Object.keys(sandbox).length === 2 && sandbox.networkAccess === false;
  return sandbox.type === 'workspaceWrite' && Object.keys(sandbox).length === 5 && sandbox.networkAccess === false &&
    sandbox.excludeTmpdirEnvVar === false && sandbox.excludeSlashTmp === false && Array.isArray(sandbox.writableRoots) &&
    sandbox.writableRoots.length <= 1 && sandbox.writableRoots.every(root => typeof root === 'string' && path.isAbsolute(root));
}

function validReviewer(p, full, workspace) {
  return p.approvalPolicy === (full ? 'never' : 'on-request') &&
    (p.approvalsReviewer === 'user' || workspace && p.approvalsReviewer === 'guardian_subagent');
}

function validAnswer(request, answer) {
  const { method, params = {} } = request ?? {};
  switch (method) {
    case 'item/tool/requestUserInput': {
      if (!object(answer.answers)) return false;
      const ids = new Set(params.questions?.map(q => q.id));
      return ids.size > 0 && Object.entries(answer.answers).every(([id, value]) =>
        ids.has(id) && Array.isArray(value?.answers) && value.answers.length > 0 &&
        value.answers.every(text => typeof text === 'string' && text.trim()));
    }
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval': {
      const decisions = params.availableDecisions ?? ['accept', 'decline', 'cancel'];
      return Array.isArray(decisions) && decisions.some(decision => isDeepStrictEqual(decision, answer.decision));
    }
    case 'item/permissions/requestApproval':
      return answer.scope === 'turn' && object(answer.permissions) &&
        (!Object.keys(answer.permissions).length || isDeepStrictEqual(params.permissions, answer.permissions));
    case 'elicitation/create':
      return answer.action === 'decline' && answer.content === null ||
        answer.action === 'accept' && object(answer.content) &&
        !Object.keys(answer.content).length && !params.requestedSchema?.required?.length;
    default:
      return false;
  }
}

function writeRequest(input) {
  const { method, path: route, body, threadId } = input ?? {};
  if (method === 'POST' && route === '/rpc' && object(body?.params)) {
    const { method: rpc, params } = body;
    const fields = writeFields.get(rpc);
    if (!fields) throw refusal('WRITE_METHOD', 'Core write method is unavailable.');
    const p = Object.fromEntries(Object.entries(params).filter(([key]) => fields.includes(key)));
    if ((rpc === 'thread/start' || rpc === 'turn/start') && !validPermissions(p, rpc)) {
      throw refusal('WRITE_INPUT', 'The Core permission settings are invalid.');
    }
    if (rpc === 'thread/start') {
      const effort = p.config?.model_reasoning_effort;
      p.config = { 'features.apps': true, 'features.plugins': true,
        ...(typeof effort === 'string' ? { model_reasoning_effort: effort } : {}) };
      const inheritPermissions = p.inheritPermissions === true;
      delete p.inheritPermissions;
      if (p.sandbox === undefined) {
        // Organic Core supplies its own defaults for absent fields. Explicit null lets App Server load config.toml.
        if (inheritPermissions) p.sandbox = null;
        p.approvalPolicy = inheritPermissions ? null : 'on-request';
        delete p.approvalsReviewer;
      }
    } else if (!nonempty(p.threadId)) throw refusal('WRITE_TARGET', 'A Core thread ID is required.');
    if (rpc === 'thread/readState/update') {
      const type = p.operation?.type;
      if (!['read', 'unread'].includes(type) || !nonempty(p.expectedRevision) || p.expectedRevision.length > 400) {
        throw refusal('WRITE_INPUT', 'Read state requires a current revision and a read or unread operation.');
      }
      p.operation = { type };
    }
    if (rpc === 'thread/name/set' && (typeof p.name !== 'string' || !p.name.trim())) throw refusal('WRITE_INPUT', 'A chat name is required.');
    if (rpc === 'turn/interrupt' && !nonempty(p.turnId) || rpc === 'turn/steer' && !nonempty(p.expectedTurnId)) {
      throw refusal('WRITE_INPUT', 'A Core turn ID is required.');
    }
    if (rpc === 'turn/start' || rpc === 'turn/steer') {
      if (!nonempty(p.clientUserMessageId) || !Array.isArray(p.input) || p.input.length !== 1 ||
          p.input[0]?.type !== 'text' || typeof p.input[0].text !== 'string' || !p.input[0].text.trim()) {
        throw refusal('WRITE_INPUT', 'A client message ID and text are required.');
      }
      p.input = [{ type: 'text', text: p.input[0].text }];
    }
    return { request: { method, path: route, body: { method: rpc, params: p } }, threadId: p.threadId, rpc };
  }
  if (method === 'POST' && typeof route === 'string' && /^\/approvals\/[a-z\d][\w-]*$/i.test(route) &&
      object(body) && nonempty(threadId)) {
    return { request: { method, path: route, body }, threadId, approvalId: route.split('/').at(-1) };
  }
  throw refusal('WRITE_METHOD', 'Core write method is unavailable.');
}

class CoreWrites {
  #created = new Set();
  #rounds;
  #quota = false;
  #responses = new Set();

  constructor(mode, roundsFile, log, roundsLimit = 18, testTitles = false) {
    this.mode = mode;
    this.roundsFile = roundsFile;
    this.log = log;
    this.roundsLimit = roundsLimit;
    this.testTitles = testTitles;
  }

  get created() { return [...this.#created]; }

  observe(value) {
    if (this.mode === 'allowlist' && !this.#quota && quota.test(JSON.stringify(value))) {
      this.#quota = true;
      this.log('OC_CORE_TEST_QUOTA further writes blocked');
    }
  }

  async run(input, { json, health, workRoot }) {
    if (this.mode === 'read-only') throw refusal('READ_ONLY', 'Core is in read-only mode.');
    if (this.#quota) throw refusal('TEST_QUOTA', 'The live test stopped after a quota error.');
    const { request, threadId, rpc, approvalId } = writeRequest(input);
    const test = this.mode === 'allowlist';
    const p = request.body.params;
    if (test && rpc !== 'thread/start' && !this.#created.has(threadId)) {
      this.log(`OC_CORE_TEST_REFUSED ${rpc ?? 'approval'} thread=${JSON.stringify(threadId)}`);
      throw refusal('WRITE_TARGET', 'The live test can only write to threads created by this process.');
    }
    if (approvalId) {
      if (this.#responses.has(approvalId)) throw refusal('APPROVAL_BUSY', 'A response is already being sent.');
      this.#responses.add(approvalId);
      try {
        let snapshot;
        try { snapshot = await health(); }
        catch (error) { throw refusal('CORE_NOT_READY', error.message); }
        const pending = snapshot.pendingApprovals?.find(a => a.approvalId === approvalId);
        if (!pending || (pending.threadId ?? pending.request?.params?.threadId) !== threadId) {
          throw refusal('APPROVAL_EXPIRED', 'This request is no longer pending in this conversation.');
        }
        if (!validAnswer(pending.request, request.body)) {
          throw refusal('WRITE_INPUT', 'The response does not match the choices offered by Core.');
        }
        if (test) {
          const command = pending.request?.params?.command;
          const kind = pending.request?.method;
          const echo = typeof command === 'string' && /^(?:(?:\/bin\/(?:zsh|bash|sh)|zsh|bash|sh) -l?c ['"])?echo hello['"]?$/.test(command.trim());
          const deniesPermissions = kind === 'item/permissions/requestApproval' && !Object.keys(request.body.permissions).length;
          if (!(kind === 'item/tool/requestUserInput' && object(request.body.answers)) &&
              !(kind === 'item/commandExecution/requestApproval' && echo && ['accept', 'decline', 'cancel'].includes(request.body.decision)) &&
              !deniesPermissions) {
            throw refusal('WRITE_INPUT', 'The live test can answer its question, respond to echo hello, or deny a permission request.');
          }
        }
        return await this.#dispatch(json, request, `approval:${approvalId}`, threadId);
      } finally { this.#responses.delete(approvalId); }
    }
    if (test) {
      if (rpc === 'thread/start') {
        Object.assign(p, { cwd: workRoot, model: testModel, sandbox: 'read-only', serviceTier: 'default',
          approvalPolicy: 'on-request', approvalsReviewer: 'user',
          dynamicTools: [], config: { model_reasoning_effort: 'max', 'features.default_mode_request_user_input': true,
            'features.request_permissions_tool': true,
            'features.apps': false, 'features.plugins': false } });
      } else if (rpc === 'thread/name/set' && !/^WebUI test · .+/.test(p.name)) {
        throw refusal('WRITE_INPUT', 'Name live test chats WebUI test · …');
      } else if (rpc === 'turn/start' || rpc === 'turn/steer') {
        const text = p.input[0].text;
        if (text.length > 240 || /[\r\n]/.test(text)) throw refusal('WRITE_INPUT', 'The live test requires one short sentence.');
        if (rpc === 'turn/start') {
          Object.assign(p, { model: testModel, effort: 'max', serviceTierForTurn: 'default' });
          if (p.sandboxPolicy) {
            Object.assign(p, { sandboxPolicy: { type: 'readOnly', networkAccess: false },
              approvalPolicy: 'on-request', approvalsReviewer: 'user' });
          }
          delete p.cyberAccessProgram;
        }
        this.#recordRound(threadId, rpc);
      }
    }
    const result = await this.#dispatch(json, request, rpc, threadId);
    if (test && rpc === 'thread/start' && nonempty(result?.thread?.id)) {
      const id = result.thread.id;
      this.#created.add(id);
      this.log(`OC_CORE_TEST_CREATED thread=${id}`);
      if (this.testTitles) return result;
      const name = `WebUI test · ${id.slice(-8)}`;
      await this.#dispatch(json, { method: 'POST', path: '/rpc', body: { method: 'thread/name/set',
        params: { threadId: id, name } } }, 'thread/name/set', id);
      return { ...result, thread: { ...result.thread, name } };
    }
    return result;
  }

  #recordRound(threadId, rpc) {
    if (this.#rounds === undefined) {
      mkdirSync(path.dirname(this.roundsFile), { recursive: true });
      let rows;
      try { rows = readFileSync(this.roundsFile, 'utf8').trim().split('\n').filter(Boolean); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        rows = [];
      }
      if (!rows.length) appendFileSync(this.roundsFile, 'time\tthread_id\tmethod\tpurpose\n');
      this.#rounds = Math.max(0, rows.length - 1);
    }
    if (this.#rounds >= this.roundsLimit) throw refusal('TEST_BUDGET', `The live test has used its ${this.roundsLimit}-round budget.`);
    // Reserve before dispatch so an ambiguous transport cannot undercount. Never log the prompt.
    appendFileSync(this.roundsFile, `${new Date().toISOString()}\t${threadId}\t${rpc}\t${rpc === 'turn/steer' ? 'steer active turn' : 'send test prompt'}\n`);
    this.#rounds++;
  }

  async #dispatch(json, request, action, threadId) {
    if (this.mode === 'allowlist') this.log(`OC_CORE_TEST_WRITE ${action} thread=${threadId ?? 'new'}`);
    try {
      return await json(request);
    } catch (error) {
      this.observe({ message: error.message, ...error.details });
      throw error;
    }
  }
}

module.exports = { CoreWrites };
