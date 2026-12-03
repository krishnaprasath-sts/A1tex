import type { NextFunction, Request, Response } from 'express'
import { z } from 'zod'
import { AppError } from '../../../utils/http.js'
import { writeAuditLog } from '../../../services/audit.service.js'
import { isMaintenanceMode, setMaintenanceMode } from '../../../services/settings.service.js'
import { adminId } from './utils.js'

/** Whether the storefront is showing its "under maintenance" page. Also the public answer the storefront reads. */
export const getMaintenanceMode = async (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store')
  res.json({ enabled: await isMaintenanceMode() })
}

const bodySchema = z.object({ enabled: z.boolean() })

/** The admin panel's switch: turn the "under maintenance" page on or off. */
export const updateMaintenanceMode = async (req: Request, res: Response) => {
  const { enabled } = bodySchema.parse(req.body)
  await setMaintenanceMode(enabled, adminId(req))
  await writeAuditLog({
    adminId: adminId(req),
    action: enabled ? 'MAINTENANCE_ON' : 'MAINTENANCE_OFF',
    entity: 'setting',
    entityId: 'maintenance_mode',
  })
  res.json({ enabled })
}

/** Put in front of the routes that start a new order, so nobody can buy while the shop is closed. */
export const refuseDuringMaintenance = async (_req: Request, _res: Response, next: NextFunction) => {
  if (await isMaintenanceMode()) {
    next(new AppError(503, 'The website is under maintenance. Please try again in a little while.'))
    return
  }
  next()
}
