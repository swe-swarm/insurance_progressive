// Browser client that signs the viewer in with Microsoft (MSAL popup) and sends
// Revision Library feedback to the Copilot Studio agent autobot_claims.
import {BrowserAuthError, InteractionRequiredAuthError, PublicClientApplication} from '@azure/msal-browser';
import {ConnectionSettings, CopilotStudioClient, PowerPlatformCloud} from '@microsoft/agents-copilotstudio-client';

export class AgentFeedbackError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'AgentFeedbackError';
    this.code = code;
  }
}

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let prepared = null;

export function connectionSettings(config) {
  return new ConnectionSettings({environmentId: config.environmentId, schemaName: config.schemaName, cloud: PowerPlatformCloud.Prod});
}

function checkConfig(config) {
  if (!config || typeof config.clientId !== 'string' || !config.clientId.trim()) {
    throw new AgentFeedbackError('not-configured', 'No Entra app registration (clientId) is configured.');
  }
  for (const field of ['clientId', 'environmentId']) {
    if (!guid.test(String(config[field] ?? '').trim())) throw new AgentFeedbackError('not-configured', `agent-config.json has an invalid ${field}.`);
  }
  if (config.tenantId && !guid.test(String(config.tenantId).trim())) throw new AgentFeedbackError('not-configured', 'agent-config.json has an invalid tenantId.');
  if (!String(config.schemaName ?? '').trim()) throw new AgentFeedbackError('not-configured', 'agent-config.json has no schemaName.');
}

// Creates and initializes the MSAL application once per configuration so the
// sign-in popup can open immediately inside the Submit click.
export function prepare(config, pageUrl = globalThis.location?.href) {
  checkConfig(config);
  const redirectUri = new URL(config.redirectPath || 'auth.html', pageUrl).href;
  const key = JSON.stringify([config.tenantId, config.clientId, config.environmentId, config.schemaName, redirectUri]);
  if (prepared?.key === key) return prepared.promise;
  const settings = connectionSettings(config);
  const scope = CopilotStudioClient.scopeFromSettings(settings);
  const app = new PublicClientApplication({
    auth: {
      clientId: config.clientId.trim(),
      authority: `https://login.microsoftonline.com/${config.tenantId?.trim() || 'organizations'}`,
      redirectUri,
    },
    cache: {cacheLocation: 'sessionStorage'},
  });
  const promise = app.initialize().then(() => ({app, settings, scope}));
  prepared = {key, promise};
  promise.catch(() => { if (prepared?.key === key) prepared = null; });
  return promise;
}

function authError(error) {
  const code = error?.errorCode ?? '';
  if (code === 'user_cancelled' || code === 'access_denied') return new AgentFeedbackError('sign-in-cancelled', 'Sign-in was cancelled.', {cause: error});
  if (code === 'interaction_in_progress') return new AgentFeedbackError('sign-in-busy', 'A Microsoft sign-in window is already open.', {cause: error});
  if (code === 'popup_window_error' || code === 'empty_window_error') {
    return new AgentFeedbackError('popup-blocked', 'The Microsoft sign-in window was blocked.', {cause: error});
  }
  if (code === 'no_network_connectivity' || code === 'post_request_failed' || code === 'get_request_failed') {
    return new AgentFeedbackError('network', 'Microsoft sign-in could not be reached.', {cause: error});
  }
  if (code === 'timed_out' || code === 'monitor_window_timeout') return new AgentFeedbackError('sign-in-timeout', 'Microsoft sign-in timed out.', {cause: error});
  return new AgentFeedbackError('sign-in-failed', `Microsoft sign-in failed${error?.message ? `: ${error.message}` : '.'}`, {cause: error});
}

async function accessToken({app, scope}) {
  const scopes = [scope];
  const account = app.getActiveAccount() ?? app.getAllAccounts()[0];
  try {
    if (account) {
      try {
        return (await app.acquireTokenSilent({scopes, account})).accessToken;
      } catch (error) {
        if (!(error instanceof InteractionRequiredAuthError) && !(error instanceof BrowserAuthError)) throw error;
        const result = await app.acquireTokenPopup({scopes, account});
        app.setActiveAccount(result.account);
        return result.accessToken;
      }
    }
    const result = await app.loginPopup({scopes, prompt: 'select_account'});
    app.setActiveAccount(result.account);
    if (result.accessToken) return result.accessToken;
    return (await app.acquireTokenSilent({scopes, account: result.account})).accessToken;
  } catch (error) {
    throw authError(error);
  }
}

function agentError(error) {
  if (error instanceof AgentFeedbackError) return error;
  const message = String(error?.message ?? error ?? '');
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message)) {
    return new AgentFeedbackError('network', 'Network error while contacting Autobot Claims.', {cause: error});
  }
  const status = message.match(/\b(40[13])\b/);
  if (status) return new AgentFeedbackError('agent-denied', `Autobot Claims refused the request (HTTP ${status[1]}).`, {cause: error});
  return new AgentFeedbackError('agent-error', `Autobot Claims returned an error${message ? `: ${message.slice(0, 300)}` : '.'}`, {cause: error});
}

function withTimeout(work, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new AgentFeedbackError('timeout', `Autobot Claims did not answer within ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

// autobot_claims runs on the generative Copilot Studio harness, which has no
// event-triggered topics and ignores event activities. The event is therefore
// delivered as a message whose text is the event name plus its JSON value; the
// agent's video-feedback-to-github skill recognises that shape.
export function deliverableActivity(activity) {
  if (activity?.type !== 'event') return activity;
  return {
    type: 'message',
    text: `${activity.name}\n\`\`\`json\n${JSON.stringify(activity.value ?? null, null, 2)}\n\`\`\``,
    value: activity.value,
    channelData: {eventName: activity.name},
  };
}

// Starts a conversation, sends the feedback event activity and returns the
// activities the agent produced for that turn (plain JSON objects).
export async function sendVideoFeedback(config, activity, {pageUrl, timeoutMs = 60000, onStage} = {}) {
  const state = await prepare(config, pageUrl);
  onStage?.('signing-in');
  const token = await accessToken(state);
  if (globalThis.navigator?.onLine === false) throw new AgentFeedbackError('network', 'This browser is offline.');
  onStage?.('sending');
  const client = new CopilotStudioClient(connectionSettings(config), token);
  return withTimeout((async () => {
    try {
      const start = await client.startConversationWithResponse(true);
      if (!start.conversationId) throw new AgentFeedbackError('agent-error', 'Autobot Claims did not start a conversation.');
      const replies = [];
      for await (const reply of client.executeStreaming({...deliverableActivity(activity), conversation: {id: start.conversationId}}, start.conversationId)) {
        replies.push(JSON.parse(JSON.stringify(reply)));
      }
      return replies;
    } catch (error) {
      throw agentError(error);
    }
  })(), timeoutMs);
}
