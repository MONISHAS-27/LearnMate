import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Dashboard } from './api';

const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' });
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const colors = ['#b3405e', '#587b5d', '#be765b', '#746594', '#507b90', '#947036'];
const axisTick = { fill: 'var(--muted)', fontSize: 11 };

function formatDate(date: string, formatter: Intl.DateTimeFormat) {
  return formatter.format(new Date(`${date}T00:00:00Z`));
}

export default function Activity({ days, classrooms }: Pick<Dashboard, 'days' | 'classrooms'>) {
  const subjects = new Map<string, { title: string; counts: Map<string, number> }>();
  for (const classroom of classrooms) {
    const id = classroom.catalogSubjectId ?? classroom.subject.id;
    for (const { date, completedOnDay } of classroom.lessonProgress) {
      if (!completedOnDay) continue;
      const subject = subjects.get(id) ?? { title: classroom.subject.title, counts: new Map<string, number>() };
      subject.counts.set(date, (subject.counts.get(date) ?? 0) + completedOnDay);
      subjects.set(id, subject);
    }
  }
  const series = Array.from(subjects.values(), ({ title, counts }, index) => ({
    title, counts, key: `subject${index}`, color: colors[index] ?? `hsl(${(index * 137.5) % 360} 45% 41%)`,
  }));
  const data = days.map(({ date, lessons }) => {
    const counts = Object.fromEntries(series.map(({ key, counts }) => [key, counts.get(date) ?? null]));
    return { date, lessons, ...counts };
  });
  const total = days.reduce((sum, day) => sum + day.lessons, 0);
  return <section className="panel activity" aria-labelledby="activity-heading">
    <div className="section-heading">
      <div><h2 id="activity-heading">Weekly activity</h2><p>Lesson completions by subject · Last 7 days · India time</p></div>
      {total > 0 && <span className="activity-total"><strong>{total}</strong> {total === 1 ? 'lesson' : 'lessons'}</span>}
    </div>
    {series.length === 0 ? <p className="activity-empty">No lessons completed in the last 7 days.</p> : <>
      <ul className="activity-legend" aria-label="Subjects with completed lessons">
        {series.map(({ key, title, color }) => <li key={key}><i style={{ backgroundColor: color }} aria-hidden="true" />{title}</li>)}
      </ul>
      <div className="chart" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 6, left: 0, bottom: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
            <XAxis dataKey="date" interval={0} tickFormatter={(date) => formatDate(date, weekday)} tickLine={false} axisLine={false} tick={axisTick} />
            <YAxis allowDecimals={false} width={24} domain={[0, (max: number) => Math.max(3, max)]} tickLine={false} axisLine={false} tick={axisTick} />
            <Tooltip labelFormatter={(date) => formatDate(String(date), dateLabel)} cursor={{ fill: 'var(--surface-soft)' }} />
            {series.map(({ key, title, color }) => <Bar key={key} dataKey={key} name={title} stackId="lessons" fill={color}
              maxBarSize={52} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="activity-details">
        <summary>View activity counts</summary>
        <table><caption className="sr-only">Weekly activity</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Lessons</th><th scope="col">By subject</th></tr></thead>
          <tbody>{days.map(({ date, lessons }) => <tr key={date}>
            <th scope="row">{formatDate(date, dateLabel)}</th><td>{lessons}</td>
            <td>{series.flatMap(({ title, counts }) => counts.has(date) ? [`${title} ${counts.get(date)}`] : []).join(', ') || '—'}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </>}
  </section>;
}
