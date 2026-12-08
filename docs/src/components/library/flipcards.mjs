export const schemaUrl = 'https://microsoft.github.io/flipcard/schema/v0.1.json';
export const reviewStorageKey = 'insurance-progressive.flipcard-reviews.v1';
export const tabs = Object.freeze([
  {id: 'overview', label: 'Overview'},
  {id: 'evidence', label: 'Evidence'},
  {id: 'ranking', label: 'Ranking'},
  {id: 'comments', label: 'Comments'},
  {id: 'schema', label: 'Schema'},
]);
export const maxCommentLength = 2000;

export const reviewKey = (video) => JSON.stringify([video.id, video.digest]);

export function parseReviews(raw) {
  if (raw === null) return Object.create(null);
  const parsed = JSON.parse(raw);
  if (!parsed || parsed.version !== 1 || !parsed.reviews || typeof parsed.reviews !== 'object' || Array.isArray(parsed.reviews)) {
    throw new Error('Invalid Flipcard reviews.');
  }
  const reviews = Object.create(null);
  for (const [key, item] of Object.entries(parsed.reviews)) {
    if (!item || (item.vote !== -1 && item.vote !== 0 && item.vote !== 1)
        || typeof item.comment !== 'string' || item.comment.length > maxCommentLength) {
      throw new Error('Invalid Flipcard review.');
    }
    reviews[key] = {vote: item.vote, comment: item.comment};
  }
  return reviews;
}

export function reviewFor(video, reviews) {
  return video ? reviews[reviewKey(video)] ?? {vote: 0, comment: ''} : {vote: 0, comment: ''};
}

export function rankScore(video, reviews) {
  return video ? reviewFor(video, reviews).vote : -2;
}

export function makeFlipcard(project, video, links = {}) {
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
      localFeedbackIncluded: false,
      ranking: {scope: 'browser-local', scores: {up: 1, unranked: 0, down: -1}},
    },
  };
}
