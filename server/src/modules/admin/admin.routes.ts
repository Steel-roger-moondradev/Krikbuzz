import { Router } from 'express'
import { authenticate, authorize } from '../../middleware/auth.middleware.js'
import {
  getDemoControlController,
  startDemoController,
  pauseDemoController,
  resetDemoController,
} from './admin.controller.js'

const router = Router()
router.use(authenticate, authorize('ADMIN'))
router.get('/demo', getDemoControlController)
router.post('/demo/start', startDemoController)
router.post('/demo/pause', pauseDemoController)
router.post('/demo/reset', resetDemoController)

export default router
