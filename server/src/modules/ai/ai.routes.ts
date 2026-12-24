import { Router } from 'express'
import { authenticate } from '../../middleware/auth.middleware.js'
import { askMatchController, getCommentaryController } from './ai.controller.js'

const aiRouter = Router()

aiRouter.get('/:id/commentary', getCommentaryController)
aiRouter.post('/:id/ask', authenticate, askMatchController)

export default aiRouter
