import { Router } from 'express'
import { authenticate, authorize } from '../../middleware/auth.middleware.js'
import {
  getDemoControlController,
  startDemoController,
  pauseDemoController,
  resetDemoController,
  getAiSettingsController,
  updateAiSettingsController,
} from './admin.controller.js'

const router = Router()
router.use(authenticate, authorize('ADMIN'))
router.get('/demo', getDemoControlController)
router.get('/demo/ai-settings', getAiSettingsController)
router.patch('/demo/ai-settings', updateAiSettingsController)
router.post('/demo/start', startDemoController)
router.post('/demo/pause', pauseDemoController)
router.post('/demo/reset', resetDemoController)

export default router
