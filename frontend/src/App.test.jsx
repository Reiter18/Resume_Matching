import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USER, mockApi, renderApp } from './test/utils.jsx'
import { setToken } from './auth/token.js'

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('роутинг и защита страниц', () => {
  it('гостя с главной отправляет на страницу входа', async () => {
    mockApi()
    renderApp('/')
    expect(await screen.findByRole('button', { name: 'Войти' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('вошедший видит ленту, навигацию и свой email', async () => {
    const fetchMock = mockApi({ 'GET /me': { status: 200, body: USER } })
    setToken('valid-token')
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Лента вакансий' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Профиль и резюме' })).toBeInTheDocument()
    expect(screen.getByText(USER.email)).toBeInTheDocument()
    expect(screen.queryByTitle('Состояние бэкенда')).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/health')).toBe(false)
  })

  it('публичная подборка показывает разрешённые поля и загружается анонимно', async () => {
    const fetchMock = mockApi({
      'GET /public/shares/abc123': {
        status: 200,
        body: {
          expires_at: '2026-12-20T12:00:00Z',
          min_score: 70,
          matches: [
            { title: 'Python-разработчик', company: 'Acme', url: 'https://example.com/vacancy', score: 90, breakdown: { skills: 100 } },
            { title: 'Другая вакансия', company: 'Неизвестный источник', url: 'javascript:alert(1)', score: 70 },
          ],
          skills: ['Python'],
        },
      },
    })
    renderApp('/s/abc123')
    expect(screen.getByRole('heading', { name: 'Публичная подборка' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Python-разработчик' })).toHaveAttribute('href', 'https://example.com/vacancy')
    expect(screen.queryByRole('link', { name: 'Другая вакансия' })).not.toBeInTheDocument()
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText('Python')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Зарплатные ожидания' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Разбор оценки'))
    expect(screen.getByText('100%')).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith('/api/public/shares/abc123', expect.objectContaining({ credentials: 'omit' }))
    expect(fetchMock.mock.calls[0][1].headers).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('отозванная ссылка показывает сообщение без входа в аккаунт', async () => {
    mockApi()
    renderApp('/s/revoked')
    expect(await screen.findByRole('alert')).toHaveTextContent('Подборка недоступна')
    expect(screen.queryByRole('button', { name: 'Войти' })).not.toBeInTheDocument()
  })

  it('просроченный токен (401 на /me) выбрасывает на вход', async () => {
    mockApi({ 'GET /me': { status: 401, body: { detail: 'Требуется вход' } } })
    setToken('expired-token')
    renderApp('/profile')
    expect(await screen.findByRole('button', { name: 'Войти' })).toBeInTheDocument()
    expect(localStorage.getItem('jobmatch_token')).toBeNull()
  })
})
