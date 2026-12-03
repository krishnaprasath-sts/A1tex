import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { maintenanceEnabledFrom } from '../../src/services/settings.service.js'

describe('maintenanceEnabledFrom', () => {
  it('is on only when the stored setting says enabled: true', () => {
    assert.equal(maintenanceEnabledFrom({ enabled: true }), true)
    assert.equal(maintenanceEnabledFrom({ enabled: true, changedAt: '2026-12-03T10:00:00.000Z', changedBy: 1 }), true)
  })

  it('is off when the setting is missing or says anything else, so a damaged value never closes the shop', () => {
    for (const value of [undefined, null, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }, 'true', true, []]) {
      assert.equal(maintenanceEnabledFrom(value), false, JSON.stringify(value))
    }
  })
})
