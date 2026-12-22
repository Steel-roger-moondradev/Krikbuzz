import { Router } from 'express'

import { authenticate } from '../../middleware/auth.middleware.js'
import {
  getCurrentUserController,
  loginController,
  signupController,
} from './auth.controller.js'

const authRouter = Router()

authRouter.post('/signup', signupController)
authRouter.post('/login', loginController)
authRouter.get('/me', authenticate, getCurrentUserController)

export default authRouter