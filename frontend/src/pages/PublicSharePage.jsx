import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { CRITERIA } from './feed/labels.js'
import Card from './profile/Card.jsx'

async function getShare(token, signal) {
  const response = await fetch(`/api/public/shares/${encodeURIComponent(token)}`, {
    signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
  })
  if (response.status === 404) throw new Error('Подборка недоступна. Возможно, срок ссылки истёк или её отозвали.')
  if (response.status === 429) throw new Error('Слишком много запросов. Попробуйте позже.')
  if (!response.ok) throw new Error('Не удалось загрузить подборку. Попробуйте ещё раз.')
  return response.json()
}

function sourceUrl(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

function PublicMatch({ match }) {
  const url = sourceUrl(match.url)
  return (
    <li className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="break-words font-semibold">
            {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">{match.title}</a> : match.title}
          </h3>
          <p className="text-sm text-slate-600">{match.company}</p>
        </div>
        <span className="shrink-0 rounded bg-blue-50 px-2 py-1 text-sm font-medium text-blue-800">{match.score}%</span>
      </div>
      {Object.keys(match.breakdown ?? {}).length > 0 && (
        <details className="mt-3 text-sm text-slate-700">
          <summary className="cursor-pointer">Разбор оценки</summary>
          <dl className="mt-2 grid max-w-xs grid-cols-2 gap-1">
            {Object.entries(CRITERIA).filter(([key]) => Object.hasOwn(match.breakdown, key)).map(([key, label]) => (
              <div key={key} className="contents">
                <dt>{label}</dt>
                <dd>{match.breakdown[key] == null ? 'Нет данных' : `${match.breakdown[key]}%`}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </li>
  )
}

export default function PublicSharePage() {
  const { token } = useParams()
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['public-share', token],
    queryFn: ({ signal }) => getShare(token, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-5 sm:p-8">
      <meta name="robots" content="noindex, nofollow" />
      <header>
        <p className="text-sm font-semibold text-slate-600">JobMatch</p>
        <h1 className="mt-1 text-2xl font-semibold">Публичная подборка</h1>
        {data && (
          <p className="mt-1 text-sm text-slate-600">
            Только просмотр
            {data.expires_at && ` · до ${new Date(data.expires_at).toLocaleDateString('ru-RU')}`}
          </p>
        )}
      </header>
      {isPending && <p role="status">Загрузка подборки…</p>}
      {isError && (
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p role="alert">{error.message}</p>
          <button type="button" className="mt-2 text-blue-700 underline" onClick={() => refetch()}>Повторить</button>
        </div>
      )}
      {Array.isArray(data?.matches) && (
        <Card title="Вакансии">
          {data.min_score != null && <p className="mb-3 text-sm text-slate-600">Минимальная оценка: {data.min_score}%</p>}
          {data.matches.length ? (
            <ul className="space-y-3">{data.matches.map((match, index) => <PublicMatch key={index} match={match} />)}</ul>
          ) : <p>В подборке пока нет подходящих вакансий.</p>}
        </Card>
      )}
      {Array.isArray(data?.skills) && (
        <Card title="Навыки">
          {data.skills.length ? (
            <ul className="flex flex-wrap gap-2">
              {data.skills.map((skill) => <li key={skill} className="rounded bg-blue-50 px-2 py-1 text-sm">{skill}</li>)}
            </ul>
          ) : <p>Навыки не указаны.</p>}
        </Card>
      )}
      {data && Object.hasOwn(data, 'salary_expectations') && (
        <Card title="Зарплатные ожидания">
          {data.salary_expectations
            ? <p>От {data.salary_expectations.min_salary.toLocaleString('ru-RU')} {data.salary_expectations.currency} в месяц</p>
            : <p>Зарплатные ожидания не указаны.</p>}
        </Card>
      )}
    </main>
  )
}
