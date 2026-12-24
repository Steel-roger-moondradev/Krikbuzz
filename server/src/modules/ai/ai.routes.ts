import { Router } from 'express'
import { authenticate } from '../../middleware/auth.middleware.js'
import { askMatchController, getCommentaryController, getInningsSummariesController } from './ai.controller.js'

const aiRouter = Router()

aiRouter.get('/:id/commentary', getCommentaryController)
aiRouter.get('/:id/summary', getInningsSummariesController)
aiRouter.post('/:id/ask', authenticate, askMatchController)

export default aiRouter
