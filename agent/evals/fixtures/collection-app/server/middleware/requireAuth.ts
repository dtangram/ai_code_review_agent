import type { NextFunction, Request, Response } from 'express';
import { verifySession } from '../session';

export const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const user = await verifySession(req.cookies?.session);
  if (!user) {
    res.status(401).json({ error: 'Please sign in' });
    return;
  }
  req.user = user;
  next();
};
