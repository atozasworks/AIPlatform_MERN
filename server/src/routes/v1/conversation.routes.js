import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  createConversationSchema,
  updateConversationSchema,
  conversationIdSchema,
  listConversationsSchema,
  searchConversationsSchema,
  editMessageSchema,
  messageIdSchema,
  messageFeedbackSchema,
} from '../../validators/conversation.validator.js';
import {
  chatStreamSchema,
  streamJobSchema,
  cancelJobSchema,
} from '../../validators/ai.validator.js';
import * as conversationController from '../../controllers/conversation.controller.js';
import { streamChat, resumeStream, cancelGeneration } from '../../controllers/ai.controller.js';
import { Conversation } from '../../models/Conversation.js';
import { planGate } from '../../billing/plans.js';

const router = Router();

router.use(requireAuth);

// ── ATOZAS plan locks (atozas-features.json). Each looks only at the part of
// the request it is about, and none refuses while billing is off. ──
const pinGate = planGate('pinned_chats', {
  when: (req) => req.body?.pinned === true,
  // Chats the person has pinned now, without this one (pinning it twice changes nothing).
  total: (req) =>
    Conversation.countDocuments({
      user: req.user._id,
      pinned: true,
      deletedAt: null,
      _id: { $ne: req.params.id },
    }),
});
// Unarchiving is always allowed, so no chat can get stuck in the archive.
const archiveGate = planGate('archive_chats', {
  count: 0,
  when: (req) => req.body?.archived === true,
});
const shareGate = planGate('share_links', {
  // A chat that already has a link gets the same link back: not a new one.
  when: async (req) =>
    Boolean(
      await Conversation.exists({
        _id: req.params.id,
        user: req.user._id,
        deletedAt: null,
        shareToken: null,
      }),
    ),
});
const privateMessageGate = planGate('private_messages');

router.post('/', validate(createConversationSchema), conversationController.create);
router.get('/', validate(listConversationsSchema), conversationController.list);
// Before '/:id', so 'search' is not read as a conversation id.
router.get('/search', validate(searchConversationsSchema), conversationController.search);
router.get('/:id', validate(conversationIdSchema), conversationController.getOne);
router.get('/:id/messages', validate(conversationIdSchema), conversationController.messages);
router.post(
  '/:id/messages/:messageId/edit',
  validate(editMessageSchema),
  conversationController.editMessage,
);
// Mark a single message private: links a unique code + emails it as a receipt.
router.post(
  '/:id/messages/:messageId/private',
  validate(messageIdSchema),
  privateMessageGate,
  conversationController.makeMessagePrivate,
);
// Rate an assistant reply: 'like', 'dislike', or null to clear the rating.
router.post(
  '/:id/messages/:messageId/feedback',
  validate(messageFeedbackSchema),
  conversationController.messageFeedback,
);

router.patch(
  '/:id',
  validate(updateConversationSchema),
  pinGate,
  archiveGate,
  conversationController.update,
);
router.post('/:id/share', validate(conversationIdSchema), shareGate, conversationController.share);
router.delete('/:id/share', validate(conversationIdSchema), conversationController.unshare);
router.delete('/:id', validate(conversationIdSchema), conversationController.remove);

// Streaming chat lives under the conversation it belongs to.
router.post('/:id/stream', validate(chatStreamSchema), streamChat);
// Re-attach after a refresh or dropped connection, replaying from `lastSeq`.
router.get('/:id/stream/:jobId', validate(streamJobSchema), resumeStream);
// Stop Generation.
router.post('/:id/stream/:jobId/cancel', validate(cancelJobSchema), cancelGeneration);

export default router;
