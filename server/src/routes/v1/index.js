import { Router } from 'express';
import authRoutes from './auth.routes.js';
import conversationRoutes from './conversation.routes.js';
import folderRoutes from './folder.routes.js';
import promptTemplateRoutes from './promptTemplate.routes.js';
import aiRoutes from './ai.routes.js';
import ragRoutes from './rag.routes.js';
import adminRoutes from './admin.routes.js';
import publicChatRoutes from './publicChat.routes.js';
import billingRoutes from './billing.routes.js';

/**
 * Versioned API router mounted at /api/v1 (§24).
 */
const router = Router();

router.get('/', (_req, res) =>
  res.json({ success: true, data: { name: 'ATOZAS AI API', version: 'v1' } }),
);

router.use('/auth', authRoutes);
router.use('/conversations', conversationRoutes);
router.use('/folders', folderRoutes);
router.use('/prompt-templates', promptTemplateRoutes);
router.use('/ai', aiRoutes);
router.use('/rag', ragRoutes);
router.use('/admin', adminRoutes);
// Pre-login Public/Private chat — separate from authenticated /conversations.
router.use('/public', publicChatRoutes);
// ATOZAS plans: GET /billing/me (the price list itself is drawn by the browser).
router.use('/billing', billingRoutes);

export default router;
