import type { Request, Response } from 'express';
import { runCodeReviewAgent } from '../services/agent.service';
import { runRemoteReviewAgent } from '../services/agentProxy.service';
import { publishReviewToGithub, fetchPullRequestTitle, listPullRequests } from '../services/github.service';
import { ALLOWED_REPOS, isAllowedRepo } from '../consts/agent.consts';
import {
  completeReview,
  createReview,
  deleteReview,
  failReview,
  getReviewById,
  listReviews,
} from '../db/models/review.model';
import { closeSse, initSse, sendSseEvent, startSseHeartbeat } from '../utils/sse';
import { logServerError } from '../utils/errors';
import {
  validatePublishReview,
  validateRepoParam,
  validateReviewIdParam,
  validateReviewRequest,
} from '../utils/validation';

export const startReview = async (req: Request, res: Response): Promise<void> => {
  const { body } = req;
  const parsed = validateReviewRequest(body);
  // Note: parsed.success / parsed.error / parsed.data are kept as dot notation
  // deliberately — Zod's SafeParseReturnType is a discriminated union, and
  // TypeScript only narrows it via direct property checks on `parsed` itself.
  // Destructuring `success` first would lose that narrowing on `parsed.error`/`.data`.
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const request = parsed.data;
  const { repoOwner, repoName } = request;

  if (!isAllowedRepo(repoOwner, repoName)) {
    res.status(403).json({
      error: `This demo only reviews a fixed set of repos. Allowed: ${ALLOWED_REPOS.join(', ')}`,
    });
    return;
  }

  const { pullNumber } = request;

  let reviewId: string;
  try {
    const prTitle = await fetchPullRequestTitle(repoOwner, repoName, pullNumber);
    const review = await createReview(request, prTitle);
    reviewId = review.id;
  } catch (err) {
    logServerError('startReview:createReview', err);
    res.status(500).json({ error: "Couldn't start the review. Please try again." });
    return;
  }

  initSse(res);
  const stopHeartbeat = startSseHeartbeat(res);

  // The browser closing the stream (Cancel review, or leaving the page) stops
  // the agent instead of letting it run, and bill, to the end unseen
  const cancel = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) cancel.abort();
  });

  // Feature flag: with AGENT_SERVICE_URL set, the Python service (agent/) runs
  // the review and this server relays its events. Unset, the in-process Node
  // agent runs as before, so the switch is one config var either way.
  const runAgent = process.env.AGENT_SERVICE_URL ? runRemoteReviewAgent : runCodeReviewAgent;

  try {
    const comments = await runAgent(request, (event) => sendSseEvent(res, event), cancel.signal);
    await completeReview(reviewId, comments);
    sendSseEvent(res, {
      type: 'done',
      label: 'Saved',
      detail: reviewId,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    if (cancel.signal.aborted) {
      await deleteReview(reviewId).catch((deleteErr) => logServerError('startReview:deleteReview', deleteErr));
      return;
    }
    logServerError('startReview:runCodeReviewAgent', err);
    await failReview(reviewId);
    sendSseEvent(res, {
      type: 'error',
      label: 'Something went wrong while reviewing this pull request. Please try again.',
      timestamp: new Date().toISOString(),
    });
  } finally {
    stopHeartbeat();
    closeSse(res);
  }
};

export const getReview = async (req: Request, res: Response): Promise<void> => {
  const { params } = req;
  const parsed = validateReviewIdParam(params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const { id } = parsed.data;

  let review;
  try {
    review = await getReviewById(id);
  } catch (err) {
    logServerError('getReview', err);
    res.status(500).json({ error: "Couldn't load this review. Please try again." });
    return;
  }

  if (!review) {
    res.status(404).json({ error: 'Review not found' });
    return;
  }

  res.status(200).json(review);
};

export const publishReview = async (req: Request, res: Response): Promise<void> => {
  const { params, body } = req;

  const idParsed = validateReviewIdParam(params);
  if (!idParsed.success) {
    res.status(400).json({ error: idParsed.error.flatten() });
    return;
  }

  const bodyParsed = validatePublishReview(body);
  if (!bodyParsed.success) {
    res.status(400).json({ error: bodyParsed.error.flatten() });
    return;
  }

  const { id } = idParsed.data;
  const { comments } = bodyParsed.data;

  let review;
  try {
    review = await getReviewById(id);
  } catch (err) {
    logServerError('publishReview:getReviewById', err);
    res.status(500).json({ error: "Couldn't load this review. Please try again." });
    return;
  }

  if (!review) {
    res.status(404).json({ error: 'Review not found' });
    return;
  }

  const { repoOwner, repoName, pullNumber } = review;

  if (!isAllowedRepo(repoOwner, repoName)) {
    res.status(403).json({ error: 'This demo can only publish to a fixed set of repos.' });
    return;
  }

  try {
    const { htmlUrl } = await publishReviewToGithub(repoOwner, repoName, pullNumber, comments);
    res.status(200).json({ htmlUrl });
  } catch (err) {
    logServerError('publishReview:publishReviewToGithub', err);
    res.status(502).json({
      error: "Couldn't publish the review to GitHub. Please try again, or check that the PR still exists.",
    });
  }
};

export const listReviewsHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    const reviews = await listReviews();
    res.status(200).json(reviews);
  } catch (err) {
    logServerError('listReviewsHandler', err);
    res.status(500).json({ error: "Couldn't load review history. Please try again." });
  }
};

export const listAllowedReposHandler = (_req: Request, res: Response): void => {
  res.status(200).json({ repos: ALLOWED_REPOS });
};

export const listPullsHandler = async (req: Request, res: Response): Promise<void> => {
  const { params } = req;
  const parsed = validateRepoParam(params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const { owner, repo } = parsed.data;

  if (!isAllowedRepo(owner, repo)) {
    res.status(403).json({ error: 'This demo only lists pull requests for a fixed set of repos.' });
    return;
  }

  try {
    const pulls = await listPullRequests(owner, repo);
    res.status(200).json({ pulls });
  } catch (err) {
    logServerError('listPullsHandler', err);
    res.status(502).json({ error: "Couldn't load pull requests from GitHub." });
  }
};