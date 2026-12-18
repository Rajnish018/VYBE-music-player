import { Router } from 'express';
import {
  getCurrentUser,
  login,
  logout,
  refreshToken,
  register,
} from '../controller/auth.controller';
import { authenticate } from '../middleware/auth.middleware';

const router = Router();

// GET /api/auth/me
router.get('/me', authenticate, getCurrentUser);

// POST /api/auth/register
router.post('/register', register);

// POST /api/auth/login
router.post('/login', login);

// POST /api/auth/refresh
router.post('/refresh', refreshToken);

// POST /api/auth/logout
router.post('/logout', logout);

export default router;
