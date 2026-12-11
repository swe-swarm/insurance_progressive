export const schemaUrl = 'https://microsoft.github.io/flipcard/schema/v0.1.json';
export const reviewStorageKey = 'insurance-progressive.flipcard-reviews.v1';
export const reviewStorageVersion = 2;
export const tabs = Object.freeze([
  {id: 'overview', label: 'Overview'},
  {id: 'evidence', label: 'Evidence'},
  {id: 'ranking', label: 'Ranking'},
  {id: 'comments', label: 'Comments'},
  {id: 'schema', label: 'Schema'},
]);
export const maxCommentLength = 2000;
// Flipcard v0.1 sets additionalProperties:false at the top level; only metadata is open.
export const flipcardFields = Object.freeze(['$schema', 'version', 'id', 'title', 'design', 'schema', 'workflow', 'metadata']);
export const reviewExtension = 'x-review';
export const ratingScale = Object.freeze({min: 1, max: 10, minLabel: 'Poor', maxLabel: 'Excellent'});
export const ratingValues = Object.freeze(Array.from({length: ratingScale.max}, (_, index) => index + 1));
// Storage version 1 kept thumbs up (+1) / thumbs down (-1); they map symmetrically onto 1-10.
export const legacyVoteRatings = Object.freeze({'1': 8, '-1': 3});
export const feedbackAgent = Object.freeze({name: 'autobot_claims', repo: 'swe-swarm/insurance_progressive', event: 'videoFeedback'});
export const feedbackTimeoutMs = 60000;
export const stageMessages = Object.freeze({
  'signing-in': 'Signing in with Microsoft in the pop-up window…',
  sending: 'Sending to Autobot Claims and waiting for the issue link…',
});
export const submissionStates = Object.freeze(['filed', 'unconfirmed', 'not-connected', 'failed']);
const issuePattern = /https:\/\/github\.com\/swe-swarm\/insurance_progressive\/issues\/(\d+)/;
const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const reviewKey = (video) => JSON.stringify([video.id, video.digest]);
export const isRating = (value) => Number.isInteger(value) && value >= ratingScale.min && value <= ratingScale.max;
const emptyReview = () => ({rating: null, comment: '', submission: null});
const plain = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function parseSubmission(value) {
  if (value === null || value === undefined) return null;
  if (!plain(value) || !submissionStates.includes(value.status) || typeof value.at !== 'string' || !Number.isFinite(Date.parse(value.at))
      || (value.issueUrl !== undefined && !(typeof value.issueUrl === 'string' && issuePattern.test(value.issueUrl)))
      || (value.issueNumber !== undefined && !Number.isInteger(value.issueNumber))
      || (value.message !== undefined && typeof value.message !== 'string')
      || (value.reply !== undefined && typeof value.reply !== 'string')) throw new Error('Invalid Flipcard submission record.');
  const {status, at, issueUrl, issueNumber, message, reply} = value;
  return {status, at, ...(issueUrl ? {issueUrl, issueNumber} : {}), ...(message ? {message} : {}), ...(reply ? {reply} : {})};
}

export function parseReviews(raw) {
  if (raw === null) return Object.create(null);
  const parsed = JSON.parse(raw);
  if (!parsed || (parsed.version !== 1 && parsed.version !== reviewStorageVersion) || !plain(parsed.reviews)) {
    throw new Error('Invalid Flipcard reviews.');
  }
  const reviews = Object.create(null);
  for (const [key, item] of Object.entries(parsed.reviews)) {
    if (!plain(item) || typeof item.comment !== 'string' || item.comment.length > maxCommentLength) throw new Error('Invalid Flipcard review.');
    if (parsed.version === 1) {
      if (item.vote !== -1 && item.vote !== 0 && item.vote !== 1) throw new Error('Invalid Flipcard review.');
      reviews[key] = {rating: legacyVoteRatings[item.vote] ?? null, comment: item.comment, submission: null,
        ...(item.vote ? {legacyVote: item.vote} : {})};
      continue;
    }
    if ((item.rating !== null && !isRating(item.rating)) || (item.legacyVote !== undefined && item.legacyVote !== 1 && item.legacyVote !== -1)) {
      throw new Error('Invalid Flipcard review.');
    }
    reviews[key] = {rating: item.rating, comment: item.comment, submission: parseSubmission(item.submission),
      ...(item.legacyVote ? {legacyVote: item.legacyVote} : {})};
  }
  return reviews;
}

export const serializeReviews = (reviews) => JSON.stringify({version: reviewStorageVersion, reviews});

export function reviewFor(video, reviews) {
  return video ? reviews[reviewKey(video)] ?? emptyReview() : emptyReview();
}

// Returns a new reviews map; a rating change clears the "migrated from thumbs" marker.
export function updateReview(reviews, video, patch) {
  const next = {...reviewFor(video, reviews), ...patch};
  if ('rating' in patch) delete next.legacyVote;
  if (next.rating !== null && !isRating(next.rating)) throw new Error(`Rating must be ${ratingScale.min}-${ratingScale.max}.`);
  if (typeof next.comment !== 'string' || next.comment.length > maxCommentLength) throw new Error('Comment is too long.');
  const updated = Object.assign(Object.create(null), reviews);
  if (next.rating || next.comment || next.submission) updated[reviewKey(video)] = next; else delete updated[reviewKey(video)];
  return updated;
}

// Rated renders sort first (10 down to 1), then unranked renders, then projects without a render.
export function rankScore(video, reviews) {
  return video ? reviewFor(video, reviews).rating ?? 0 : -1;
}

export function ratingLabel(rating) {
  if (!isRating(rating)) return 'Unranked';
  const word = rating === ratingScale.min ? ` (${ratingScale.minLabel})` : rating === ratingScale.max ? ` (${ratingScale.maxLabel})` : '';
  return `${rating} / ${ratingScale.max}${word}`;
}

export function makeFlipcard(project, video, links = {}, review = null) {
  const title = video?.title ?? project.title;
  const assets = [
    ...(links.poster ? [{type: 'image', url: links.poster, alt: title}] : []),
    ...(links.movie ? [{type: 'video', url: links.movie}] : []),
  ];
  return {
    $schema: schemaUrl,
    version: '0.1',
    id: video?.id ?? project.id,
    title,
    design: {front: {title, description: project.description, assets}, back: {tabs}},
    workflow: {onFlip: 'overview', actions: [
      ...(links.source ? [{id: 'source', type: 'openUrl', data: {url: links.source}}] : []),
      ...(links.tagging ? [{id: 'tagging', type: 'openUrl', data: {url: links.tagging}}] : []),
    ]},
    metadata: {
      projectId: project.id,
      revision: video?.revision ?? null,
      collection: video?.collection ?? null,
      state: video?.state ?? 'Not rendered',
      mediaDigest: video?.digest ?? null,
      matchingQc: video?.qc ?? null,
      evidence: project.evidence,
      localFeedbackIncluded: Boolean(review),
      ranking: {scope: 'browser-local', scale: ratingScale},
      ...(review ? {[reviewExtension]: {
        version: 1,
        scale: ratingScale,
        rating: review.rating ?? null,
        comment: review.comment ?? '',
        submission: review.submission ?? null,
        target: feedbackAgent,
      }} : {}),
    },
  };
}

// Structural check against the published Flipcard v0.1 JSON Schema.
export function flipcardProblems(card) {
  const problems = [];
  if (!plain(card)) return ['Flipcard must be an object.'];
  for (const key of Object.keys(card)) if (!flipcardFields.includes(key)) problems.push(`Unknown top-level field: ${key}`);
  for (const key of ['$schema', 'version', 'id', 'title']) if (key in card && typeof card[key] !== 'string') problems.push(`${key} must be a string`);
  if ('workflow' in card) {
    if (!plain(card.workflow)) problems.push('workflow must be an object');
    else {
      if ('onFlip' in card.workflow && typeof card.workflow.onFlip !== 'string') problems.push('workflow.onFlip must be a string');
      if ('actions' in card.workflow && (!Array.isArray(card.workflow.actions)
        || !card.workflow.actions.every((action) => plain(action) && typeof action.id === 'string' && typeof action.type === 'string'))) {
        problems.push('workflow.actions must be objects with string id and type');
      }
    }
  }
  if ('metadata' in card && !plain(card.metadata)) problems.push('metadata must be an object');
  return problems;
}

export function feedbackEventValue({project, video, review, flipcard, page, source, submittedAt = new Date().toISOString()}) {
  return {
    repo: feedbackAgent.repo,
    videoId: video.id,
    videoTitle: video.title,
    project: project.id,
    revision: video.revision ?? null,
    source,
    rating: review.rating,
    comment: review.comment,
    flipcard,
    page,
    submittedAt,
  };
}

export const feedbackEvent = (value) => ({type: 'event', name: feedbackAgent.event, value});

// Finds the filed issue link in the agent's turn; otherwise returns its message text.
export function agentOutcome(activities) {
  const replies = (activities ?? []).filter((activity) => activity && activity.type === 'message');
  const reply = replies.map((activity) => String(activity.text ?? '').trim()).filter(Boolean).join('\n\n').slice(0, 1000);
  const searchable = [...replies.map((activity) => activity.text ?? ''),
    ...(activities ?? []).filter((activity) => activity && activity.type !== 'typing')
      .map((activity) => JSON.stringify({attachments: activity.attachments ?? null, value: activity.value ?? null, suggested: activity.suggestedActions ?? null}))];
  for (const text of searchable) {
    const match = String(text).match(issuePattern);
    if (match) return {issueUrl: match[0], issueNumber: Number(match[1]), reply};
  }
  return {issueUrl: null, issueNumber: null, reply};
}

export function agentConnection(config) {
  if (!plain(config)) return {connected: false, reason: 'The Autobot Claims connection settings could not be loaded.'};
  if (typeof config.clientId !== 'string' || !config.clientId.trim()) {
    return {connected: false, reason: 'Sending to Autobot Claims is not connected yet: no Microsoft sign-in app is configured for this page.'};
  }
  if (!guidPattern.test(config.clientId.trim()) || !guidPattern.test(String(config.environmentId ?? ''))
      || (config.tenantId && !guidPattern.test(String(config.tenantId).trim())) || !config.schemaName) {
    return {connected: false, reason: 'Sending to Autobot Claims is not connected: the connection settings are incomplete.'};
  }
  return {connected: true, reason: ''};
}

const failureMessages = {
  'sign-in-cancelled': 'Sign-in was cancelled, so nothing was sent.',
  'sign-in-busy': 'A Microsoft sign-in window is already open. Finish or close it, then submit again.',
  'popup-blocked': 'The Microsoft sign-in window was blocked. Allow pop-ups for this page and submit again.',
  'sign-in-timeout': 'Microsoft sign-in was closed or did not finish within 60 seconds, so nothing was sent.',
  network: 'A network error stopped the feedback from reaching Autobot Claims. Check the connection and submit again.',
};

// Sends one feedback event through the lazily loaded agent client and turns
// every outcome into a status the page can store and show.
export async function submitFeedback({config, loadClient, value, pageUrl, timeoutMs = feedbackTimeoutMs, onStage}) {
  const at = new Date().toISOString();
  const connection = agentConnection(config);
  if (!connection.connected) {
    return {status: 'not-connected', at, message: `${connection.reason} Your rating and comment are saved in this browser only.`};
  }
  let client;
  try {
    client = await loadClient();
  } catch {
    return {status: 'failed', at, message: 'The Microsoft sign-in component could not be loaded. Your feedback is saved in this browser only.'};
  }
  try {
    const activities = await client.sendVideoFeedback(config, feedbackEvent(value), {pageUrl, timeoutMs, onStage});
    const outcome = agentOutcome(activities);
    if (outcome.issueUrl) return {status: 'filed', at, issueUrl: outcome.issueUrl, issueNumber: outcome.issueNumber, message: `Filed as issue #${outcome.issueNumber}.`, ...(outcome.reply ? {reply: outcome.reply} : {})};
    return {status: 'unconfirmed', at, ...(outcome.reply ? {reply: outcome.reply} : {}),
      message: outcome.reply ? 'Autobot Claims replied without an issue link. Your feedback is kept in this browser as not confirmed.'
        : 'Autobot Claims did not reply with an issue link. Your feedback is kept in this browser as not confirmed.'};
  } catch (error) {
    const code = error?.code ?? '';
    if (code === 'timeout') {
      return {status: 'unconfirmed', at, message: `Autobot Claims did not answer within ${Math.round(timeoutMs / 1000)} seconds. It may still file the issue; check the repository issues before submitting again. Your feedback is kept in this browser as not confirmed.`};
    }
    const reason = failureMessages[code] ?? (error?.message ? String(error.message).slice(0, 300) : 'Sending failed.');
    return {status: 'failed', at, message: `${reason} Your feedback is saved in this browser.`};
  }
}
