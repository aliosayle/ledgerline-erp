import { Router, Response } from 'express';
import {
  ALLOWED_PREF_KEYS,
  getUserPreference,
  listUserPreferences,
  setUserPreference,
} from '../services/userPreferenceService';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

function normalizeKey(raw: string): string {
  return String(raw || '')
    .trim()
    .slice(0, 120);
}

/** All allow-listed prefs for the logged-in user (defaults filled when unset). */
router.get(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!req.user?.id) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }
    const data = await listUserPreferences(req.user.id);
    res.json({ success: true, data });
  })
);

router.get(
  '/:prefKey',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const prefKey = normalizeKey(req.params.prefKey);
    if (!prefKey || !req.user?.id) {
      res.status(400).json({ success: false, error: 'Invalid preference key' });
      return;
    }
    if (!ALLOWED_PREF_KEYS.has(prefKey)) {
      res.status(400).json({ success: false, error: 'Unknown preference key' });
      return;
    }
    const data = await getUserPreference(req.user.id, prefKey);
    res.json({ success: true, data });
  })
);

router.put(
  '/:prefKey',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const prefKey = normalizeKey(req.params.prefKey);
    if (!prefKey || !req.user?.id) {
      res.status(400).json({ success: false, error: 'Invalid preference key' });
      return;
    }
    if (!ALLOWED_PREF_KEYS.has(prefKey)) {
      res.status(400).json({ success: false, error: 'Unknown preference key' });
      return;
    }
    if (!req.body || typeof req.body !== 'object' || !('value' in req.body)) {
      res.status(400).json({ success: false, error: 'Body must include { value }' });
      return;
    }
    const data = await setUserPreference(req.user.id, prefKey, (req.body as { value: unknown }).value);
    res.json({ success: true, data });
  })
);

export default router;
