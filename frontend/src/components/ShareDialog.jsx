import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client.js'
import { useAuth } from '../auth/AuthContext.jsx'
import { buttonClass, inputClass } from '../pages/profile/Card.jsx'

const options = [
  ['matches', 'Вакансии и оценки совпадения'],
  ['score_breakdown', 'Разбор по критериям'],
  ['skills', 'Навыки из резюме'],
  ['salary_expectations', 'Зарплатные ожидания'],
]

export default function ShareDialog({ onClose }) {
  const dialog = useRef(null)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [fields, setFields] = useState(['matches'])
  const [created, setCreated] = useState(null)
  const [message, setMessage] = useState('')
  const [copyError, setCopyError] = useState('')
  const list = useQuery({ queryKey: ['share-links'], queryFn: () => api('/shares') })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['share-links'] })
  const storageKey = (id) => `jobmatch:share:${user.id}:${id}`

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  function knownLink(id) {
    if (created?.id === id) return created.url
    const saved = sessionStorage.getItem(storageKey(id))
    if (!saved) return null
    return saved.replace('/api/public/shares/', '/s/')
  }
  async function copy(url) {
    setCopyError('')
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Ссылка скопирована')
    } catch {
      setCopyError('Выделите ссылку в поле и скопируйте вручную')
    }
  }
  const create = useMutation({
    mutationFn: (body) => api('/shares', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (data) => {
      const url = new URL(`/s/${data.token}`, window.location.origin).href
      setCreated({ id: data.id, url })
      setMessage('Ссылка создана')
      sessionStorage.setItem(storageKey(data.id), url)
      refresh()
    },
  })
  const revoke = useMutation({
    mutationFn: (id) => api(`/shares/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      sessionStorage.removeItem(storageKey(id))
      if (created?.id === id) setCreated(null)
      setMessage('Ссылка отозвана')
      refresh()
    },
  })

  function submit(event) {
    event.preventDefault()
    setMessage('')
    setCopyError('')
    const data = new FormData(event.currentTarget)
    create.mutate({
      title: data.get('title').trim() || null,
      allowed_fields: fields,
      expires_in_days: Number(data.get('days')),
      min_score: data.get('score') === '' ? null : Number(data.get('score')),
    })
  }

  return (
    <dialog ref={dialog} aria-labelledby="share-title" onClose={onClose}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg rounded-lg border border-slate-200 p-5 backdrop:bg-black/40">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="share-title" className="text-lg font-semibold">Поделиться подборкой</h2>
        <button type="button" onClick={() => dialog.current.close()} className="text-slate-600 underline">Закрыть</button>
      </div>
      <form onSubmit={submit} className="space-y-3">
        <label className="block">Название (видите только вы)<input name="title" maxLength="100" className={inputClass} /></label>
        <fieldset className="space-y-1">
          <legend className="mb-1 font-medium">Что увидит человек по ссылке</legend>
          {options.map(([key, label]) => (
            <label className="flex items-center gap-2" key={key}>
              <input type="checkbox" checked={fields.includes(key)}
                disabled={key === 'score_breakdown' && !fields.includes('matches')}
                onChange={(event) => setFields(event.target.checked
                  ? [...fields, key]
                  : fields.filter((field) => field !== key && (key !== 'matches' || field !== 'score_breakdown')))} />
              {label}
            </label>
          ))}
        </fieldset>
        <label className="block">Срок действия, дней<input name="days" type="number" required min="1" max="365" defaultValue="7" className={inputClass} /></label>
        <label className="block">Минимальная оценка, %<input name="score" type="number" min="0" max="100" className={inputClass} /></label>
        <button type="submit" className={buttonClass} disabled={create.isPending || !fields.length}>Создать ссылку</button>
      </form>
      {message && <p role="status" className="mt-2 text-green-700">{message}</p>}
      {(create.isError || revoke.isError || copyError) && (
        <p role="alert" className="mt-2 text-red-700">{create.error?.message || revoke.error?.message || copyError}</p>
      )}
      {created && (
        <div className="mt-3 flex items-end gap-2">
          <label className="flex-1">Ссылка для просмотра
            <input readOnly value={created.url} onFocus={(event) => event.currentTarget.select()} className={inputClass} />
          </label>
          <button type="button" className={buttonClass} onClick={() => copy(created.url)}>Копировать</button>
        </div>
      )}

      <h3 className="mt-5 font-semibold">Активные ссылки</h3>
      {list.isPending && <p>Загрузка…</p>}
      {list.isError && <p role="alert" className="text-red-700">{list.error.message}</p>}
      {list.data && !list.data.some(({ active }) => active) && <p>Активных ссылок пока нет.</p>}
      <ul className="mt-2 space-y-2 text-sm">
        {list.data?.filter(({ active }) => active).map((link) => (
          <li key={link.id} className="rounded border border-slate-200 p-2">
            <p className="font-medium">{link.title || 'Подборка'}</p>
            <p>{link.view_count} просмотров{link.expires_at && ` · до ${new Date(link.expires_at).toLocaleDateString('ru-RU')}`}</p>
            <div className="mt-1 flex gap-3">
              {knownLink(link.id) && link.id !== created?.id && (
                <button type="button" className="text-blue-700 underline" onClick={() => {
                  const url = knownLink(link.id)
                  setCreated({ id: link.id, url })
                  copy(url)
                }}>Копировать</button>
              )}
              <button type="button" className="text-red-700 underline" disabled={revoke.isPending}
                onClick={() => revoke.mutate(link.id)}>Отозвать</button>
            </div>
          </li>
        ))}
      </ul>
    </dialog>
  )
}
