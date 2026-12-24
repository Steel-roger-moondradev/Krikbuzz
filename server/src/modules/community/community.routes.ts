import { Router } from 'express'
import { authenticate, authorize } from '../../middleware/auth.middleware.js'
import { chatListController, createChatController, createPredictionController, leaderboardController } from './community.controller.js'
const router = Router()
router.post('/:id/predictions', authenticate, authorize('FAN'), createPredictionController)
router.get('/:id/leaderboard', leaderboardController)
router.get('/:id/chat', chatListController)
router.post('/:id/chat', authenticate, authorize('FAN'), createChatController)
export default router
