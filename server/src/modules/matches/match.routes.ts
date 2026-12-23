
import { Router } from 'express'

import {
  getBallHistoryController,
  getMatchController,
  getMatchesController,
} from './match.controller.js'

const matchRouter = Router()

matchRouter.get('/', getMatchesController)
matchRouter.get('/:id', getMatchController)
matchRouter.get('/:id/balls', getBallHistoryController)

export default matchRouter
