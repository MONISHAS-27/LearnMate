import { ChartNoAxesColumnIncreasing } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ActivityDay } from './api';

export default function Activity({ days }: { days: ActivityDay[] }) {
  const formatter = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' });
  const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const data = days.map((day) => {
    const date = new Date(`${day.date}T00:00:00Z`);
    return { ...day, label: formatter.format(date), full: dateLabel.format(date) };
  });
  const isEmpty = days.every(({ lessons, quizzes }) => lessons === 0 && quizzes === 0);
  return <section className="panel activity" aria-labelledby="activity-heading">
    <div className="section-heading">
      <div><h2 id="activity-heading">Weekly activity</h2><p>Last 7 days · India time</p></div>
      <span className="heading-icon"><ChartNoAxesColumnIncreasing size={20} /></span>
    </div>
    <div className="legend"><span><i className="lesson-dot" /> Lessons completed</span><span><i className="quiz-dot" /> Quizzes passed</span></div>
    {isEmpty && <p className="activity-empty">Finish a lesson or pass a quiz to see your activity here.</p>}
    <div className="chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 2, left: 0, bottom: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
          <YAxis allowDecimals={false} width={21} domain={[0, (max: number) => Math.max(3, max)]} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
          <Tooltip labelFormatter={(label, payload) => payload?.[0]?.payload.full ?? label} cursor={{ fill: 'var(--surface-soft)' }} />
          <Bar dataKey="lessons" name="Lessons completed" fill="var(--chart-lesson)" radius={[5, 5, 0, 0]} maxBarSize={16} />
          <Bar dataKey="quizzes" name="Quizzes passed" fill="var(--chart-quiz)" radius={[5, 5, 0, 0]} maxBarSize={16} />
        </BarChart>
      </ResponsiveContainer>
    </div>
    <details className="activity-details">
      <summary>View activity counts</summary>
      <table><caption className="sr-only">Weekly activity</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Lessons</th><th scope="col">Quizzes</th></tr></thead>
        <tbody>{data.map((day) => <tr key={day.date}><th scope="row">{day.full}</th><td>{day.lessons}</td><td>{day.quizzes}</td></tr>)}</tbody>
      </table>
    </details>
  </section>;
}
