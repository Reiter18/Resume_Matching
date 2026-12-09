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

test('диалог выдаёт публичную ссылку и отзыв закрывает доступ', async ({ page, browser }) => {
  await register(page)
  await page.getByRole('button', { name: 'Поделиться', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Поделиться подборкой' })
  await dialog.getByLabel('Название (видите только вы)').fill('Для ментора')
  await dialog.getByLabel('Навыки из резюме').check()
  await dialog.getByLabel('Срок действия, дней').fill('30')
  await dialog.getByRole('button', { name: 'Создать ссылку' }).click()

  const urlInput = dialog.getByLabel('Ссылка для просмотра')
  await expect(urlInput).toHaveValue(/\/s\//)
  const url = await urlInput.inputValue()
  const guest = await browser.newContext()
  try {
    const publicPage = await guest.newPage()
    await publicPage.goto(url)
    await expect(publicPage.getByRole('heading', { name: 'Публичная подборка' })).toBeVisible()
    await expect(publicPage.getByText('В подборке пока нет подходящих вакансий.')).toBeVisible()
    await expect(publicPage.getByText('Навыки не указаны.')).toBeVisible()
    await expect(publicPage.getByRole('navigation')).toHaveCount(0)
    await expect(publicPage.getByText('Для ментора', { exact: true })).toHaveCount(0)

    await dialog.getByRole('button', { name: 'Отозвать' }).click()
    await expect(dialog.getByText('Активных ссылок пока нет.')).toBeVisible()
    await publicPage.reload()
    await expect(publicPage.getByRole('alert')).toContainText('Подборка недоступна')
  } finally {
    await guest.close()
  }
})
