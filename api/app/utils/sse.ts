import type { Response } from 'express';
import type { AgentEvent } from '../types/review.types';

export const initSse = (res: Response): void => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
};

export const sendSseEvent = (res: Response, event: AgentEvent): void => {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
};

// Heroku's router drops a response that sends nothing for 55 seconds, and a
// single model call can take longer than that. An SSE comment line every 15s
// keeps the connection open; the browser's parser skips lines without `data:`.
export const startSseHeartbeat = (res: Response, intervalMs = 15000): (() => void) => {
  const timer = setInterval(() => {
    res.write(': ping\n\n');
  }, intervalMs);
  return () => clearInterval(timer);
};

export const closeSse = (res: Response): void => {
  res.end();
};
