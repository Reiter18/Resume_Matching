import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client.js'
import Card, { buttonClass, inputClass } from './profile/Card.jsx'

function SettingsForm({ initial }) {
  const [form, setForm] = useState(initial)
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body) => api('/notifications/settings', { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: (data) => queryClient.setQueryData(['notification-settings'], data),
  })
  function change(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    save.reset()
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => {
      event.preventDefault()
      save.mutate({ ...form, min_score: Number(form.min_score) })
    }}>
      <label className="flex flex-col gap-1">
        Минимальная релевантность, %
        <input type="number" min="0" max="100" required value={form.min_score} disabled={save.isPending}
          onChange={(event) => change('min_score', event.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1">
        Дайджест
        <select value={form.digest} onChange={(event) => change('digest', event.target.value)}
          disabled={save.isPending} className={inputClass}>
          <option value="off">Выключен</option>
          <option value="daily">Раз в день</option>
          <option value="weekly">Раз в неделю</option>
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={form.in_app_enabled} disabled={save.isPending}
          onChange={(event) => change('in_app_enabled', event.target.checked)} />
        Алерты в приложении
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" className={buttonClass} disabled={save.isPending}>Сохранить</button>
        {save.isSuccess && <span role="status" className="text-green-700">Сохранено</span>}
      </div>
      {save.isError && <p role="alert" className="text-red-700">{save.error.message}</p>}
    </form>
  )
}

function VacancyLinks({ items }) {
  return (
    <ul className="space-y-1 text-sm">
      {items.map((item) => (
        <li key={item.id}>
          <Link className="text-blue-700 underline" to={`/vacancies/${item.vacancy_id}`}>{item.title}</Link>
          <span className="ml-2 text-slate-600">{item.score}%</span>
        </li>
      ))}
    </ul>
  )
}

export default function NotificationsPage() {
  const settings = useQuery({ queryKey: ['notification-settings'], queryFn: () => api('/notifications/settings') })
  const inbox = useQuery({
    queryKey: ['notification-inbox'], queryFn: () => api('/notifications'),
    refetchInterval: 60_000,
  })
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Уведомления</h1>
      <Card title="Настройки уведомлений">
        {settings.isPending && <p>Загрузка…</p>}
        {settings.isError && <p role="alert" className="text-red-700">{settings.error.message}</p>}
        {settings.data && <SettingsForm initial={settings.data} />}
      </Card>
      {inbox.isPending && <p>Загрузка уведомлений…</p>}
      {inbox.isError && <p role="alert" className="text-red-700">{inbox.error.message}</p>}
      {inbox.data && (
        <>
          <Card title="Последние алерты">
            {inbox.data.alerts.length ? <VacancyLinks items={inbox.data.alerts} /> : <p>Алертов пока нет.</p>}
          </Card>
          <Card title="Дайджесты">
            {inbox.data.digests.length ? inbox.data.digests.map(({ date, items }) => (
              <div key={date} className="mb-4">
                <h3 className="mb-1 font-medium">{new Date(date).toLocaleDateString('ru-RU')}</h3>
                <VacancyLinks items={items} />
              </div>
            )) : <p>Дайджестов пока нет.</p>}
          </Card>
        </>
      )}
    </div>
  )
}
