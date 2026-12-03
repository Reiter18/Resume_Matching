import { expect, test } from '@playwright/test'
import { register } from './helpers.js'

test('настройки уведомлений сохраняются после перезагрузки', async ({ page }) => {
  await register(page)
  await page.getByRole('link', { name: 'Уведомления' }).click()
  await page.getByLabel('Минимальная релевантность, %').fill('85')
  await page.getByLabel('Дайджест').selectOption('weekly')
  await page.getByLabel('Алерты в приложении').uncheck()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Минимальная релевантность, %')).toHaveValue('85')
  await expect(page.getByLabel('Дайджест')).toHaveValue('weekly')
  await expect(page.getByLabel('Алерты в приложении')).not.toBeChecked()
})

test('диалог выдаёт публичную ссылку и отзыв закрывает доступ', async ({ page, request }) => {
  await register(page)
  await page.getByRole('button', { name: 'Поделиться', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Поделиться подборкой' })
  await dialog.getByLabel('Название (видите только вы)').fill('Для ментора')
  await dialog.getByLabel('Навыки из резюме').check()
  await dialog.getByLabel('Срок действия, дней').fill('30')
  await dialog.getByRole('button', { name: 'Создать ссылку' }).click()

  const urlInput = dialog.getByLabel('Ссылка для просмотра')
  await expect(urlInput).toHaveValue(/\/api\/public\/shares\//)
  const url = await urlInput.inputValue()
  const opened = await request.get(url)
  expect(opened.status()).toBe(200)
  expect(await opened.json()).toMatchObject({ matches: [], skills: [] })
  await expect(dialog.getByText('Для ментора', { exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'Отозвать' }).click()
  await expect(dialog.getByText('Активных ссылок пока нет.')).toBeVisible()
  expect((await request.get(url)).status()).toBe(404)
})
