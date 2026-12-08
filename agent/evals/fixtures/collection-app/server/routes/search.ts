import { Router } from 'express';
import type { Request, Response } from 'express';
import { pool } from '../db';
import { requireAuth } from '../middleware/requireAuth';
import { requireCollectionOwner } from '../middleware/requireCollectionOwner';
import { PAGE_SIZE } from '../../src/utils/paginate';

const searchRouter = Router();

searchRouter.get(
  '/collections/:collectionId/search',
  requireAuth,
  requireCollectionOwner,
  async (req: Request, res: Response): Promise<void> => {
    const { collectionId } = req.params;
    const query = String(req.query.q ?? '').trim();
    const page = Math.max(1, Number(req.query.page) || 1);

    if (query.length === 0) {
      res.status(400).json({ error: 'Search query is required' });
      return;
    }

    try {
      const { rows } = await pool.query(
        `SELECT id, title, issue_number AS "issueNumber", publisher, COUNT(*) OVER() AS total
           FROM comics
          WHERE collection_id = $1
            AND (title ILIKE $2 OR publisher ILIKE $2)
          ORDER BY title, issue_number
          LIMIT $3 OFFSET $4`,
        [collectionId, `%${query}%`, PAGE_SIZE, (page - 1) * PAGE_SIZE]
      );
      const total = rows.length > 0 ? Number(rows[0].total) : 0;
      res.status(200).json({ results: rows.map(({ total: _t, ...comic }) => comic), total });
    } catch (err) {
      console.error('[search]', err);
      res.status(500).json({ error: 'Search failed. Please try again.' });
    }
  }
);

export default searchRouter;
