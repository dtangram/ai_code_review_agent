import type { NextFunction, Request, Response } from 'express';
import { pool } from '../db';

// Every route that takes a :collectionId must run this after requireAuth, so a
// signed-in user can never read or change someone else's collection.
export const requireCollectionOwner = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { collectionId } = req.params;
  const userId = req.user?.id;

  const { rows } = await pool.query('SELECT user_id FROM collections WHERE id = $1', [collectionId]);
  if (rows.length === 0) {
    res.status(404).json({ error: 'Collection not found' });
    return;
  }
  if (rows[0].user_id !== userId) {
    res.status(403).json({ error: 'You do not have access to this collection' });
    return;
  }
  next();
};
