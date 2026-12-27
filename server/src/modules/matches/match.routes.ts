
import { Router } from 'express'
import { getPublicAiSettingsController, updatePublicAiSettingsController } from './ai-settings.controller.js'

import {
  getBallHistoryController,
  getMatchController,
  getMatchesController,
} from './match.controller.js'

const matchRouter = Router()

matchRouter.get('/', getMatchesController)
matchRouter.get('/:id', getMatchController)
matchRouter.get('/:id/ai-settings', getPublicAiSettingsController)
matchRouter.patch('/:id/ai-settings', updatePublicAiSettingsController)
matchRouter.get('/:id/balls', getBallHistoryController)

export default matchRouter
