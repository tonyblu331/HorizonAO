import { expect, test } from '@playwright/test'

test('compare: both scenes draw, and the page says so when WebGPU is missing', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  // Just wide enough for the panel to start open.
  await page.setViewportSize({ width: 760, height: 240 })
  await page.goto('/compare')

  const ready = page.locator('.compare[data-ready=true]')
  const message = page.getByText(/needs WebGPU|did not start/)
  await expect(ready.or(message).first()).toBeAttached({ timeout: 80_000 })
  if (await message.count()) return

  await expect(page.getByRole('slider', { name: 'Divider' })).toBeVisible()
  // Forced, because software rendering is too slow for Playwright's stability checks.
  await page.getByRole('combobox', { name: 'Scene' }).selectOption('city', { force: true })
  await expect(page.locator('.compare:not([data-ready])')).toBeAttached()
  await expect(ready).toBeAttached({ timeout: 80_000 })
  expect(errors).toEqual([])
})
