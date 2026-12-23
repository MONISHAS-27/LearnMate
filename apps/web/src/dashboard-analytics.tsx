import { CircleGauge, Layers3 } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import Activity from './activity';
import type { Dashboard, DashboardClassroom } from './api';

const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const attemptDateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const axisTick = { fill: 'var(--muted)', fontSize: 12 };
const lessonColor = 'var(--chart-lesson)';
const passColor = 'var(--chart-quiz)';
const attemptColor = '#a15f79';

function labelDate(date: string, formatter = dateLabel) {
  return formatter.format(new Date(`${date}T00:00:00Z`));
}

function ClassroomDistribution({ classrooms }: { classrooms: DashboardClassroom[] }) {
  const counts = [
    { name: 'In progress', count: classrooms.filter(({ archived, isComplete }) => !archived && !isComplete).length, fill: lessonColor },
    { name: 'Completed', count: classrooms.filter(({ archived, isComplete }) => !archived && isComplete).length, fill: passColor },
    { name: 'Archived', count: classrooms.filter(({ archived }) => archived).length, fill: '#82778c' },
  ];
  const slices = counts.filter(({ count }) => count > 0);
  return <section className="panel analytics-panel" aria-labelledby="classroom-distribution-heading">
    <div className="section-heading">
      <h2 id="classroom-distribution-heading">Classrooms by status</h2>
      <span className="heading-icon"><CircleGauge size={20} /></span>
    </div>
    <div className="classroom-distribution">
      <div className="classroom-donut" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer={false}>
            <Pie data={slices} dataKey="count" nameKey="name" innerRadius="66%" outerRadius="96%"
              startAngle={90} endAngle={-270} stroke="none" paddingAngle={slices.length > 1 ? 3 : 0} isAnimationActive={false} />
          </PieChart>
        </ResponsiveContainer>
        <strong>{classrooms.length}</strong>
      </div>
      <ul className="distribution-legend">{counts.map(({ name, count, fill }) => <li key={name}>
        <i style={{ backgroundColor: fill }} aria-hidden="true" /><span>{name}</span><strong>{count}</strong>
      </li>)}</ul>
    </div>
  </section>;
}

function CourseComparison({ classrooms }: { classrooms: DashboardClassroom[] }) {
  return <section className="panel analytics-panel" aria-labelledby="course-comparison-heading">
    <div className="section-heading">
      <h2 id="course-comparison-heading">Lessons by subject</h2>
      <span className="heading-icon"><Layers3 size={20} /></span>
    </div>
    <ul className="course-comparison">{classrooms.map(({ id, subject, completedIds, totalLessons }) => <li key={id}>
      <div><a className="text-link" href={`#subject-${id}`} aria-label={`${subject.title} progress charts`}>{subject.title}</a>
        <span>{completedIds.length}/{totalLessons}</span></div>
      <progress aria-label={`${subject.title} lesson progress`} value={completedIds.length} max={totalLessons} />
    </li>)}</ul>
  </section>;
}

export function DashboardOverview({ classrooms, days }: Pick<Dashboard, 'classrooms' | 'days'>) {
  return <div className="analytics-overview">
    <ClassroomDistribution classrooms={classrooms} />
    <CourseComparison classrooms={classrooms} />
    <Activity days={days} />
  </div>;
}

function LessonProgress({ classroom }: { classroom: DashboardClassroom }) {
  const { subject, lessonProgress, completedIds, totalLessons } = classroom;
  return <div className="subject-chart">
    <div className="subject-chart-heading">
      <div><h4>Lesson progress</h4><p>Last 7 days · India time</p></div>
      <strong>{completedIds.length}/{totalLessons}</strong>
    </div>
    <div className="subject-chart-plot" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={lessonProgress} margin={{ top: 9, right: 12, left: 0, bottom: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
          <XAxis dataKey="date" tickFormatter={(date) => labelDate(date)} tick={axisTick} tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis domain={[0, totalLessons]} tickCount={totalLessons + 1} allowDecimals={false} tick={axisTick} width={22} tickLine={false} axisLine={false} />
          <Tooltip labelFormatter={(date) => typeof date === 'string' ? labelDate(date) : date} />
          <Area type="stepAfter" dataKey="completed" name="Lessons completed" fill="var(--accent-soft)" stroke={lessonColor} strokeWidth={2}
            dot={{ r: 3, fill: lessonColor, strokeWidth: 0 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
    <details className="activity-details">
      <summary>View lesson counts</summary>
      <table><caption className="sr-only">{subject.title} lesson progress</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Completed</th></tr></thead>
        <tbody>{lessonProgress.map(({ date, completed }) => <tr key={date}>
          <th scope="row">{labelDate(date)}</th><td>{completed}/{totalLessons}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </div>;
}

function QuizMarks({ classroom, passMark }: { classroom: DashboardClassroom; passMark: number }) {
  const { id, subject, quizMarks, bestScore, totalLessons: maxScore } = classroom;
  const hasAttempts = quizMarks.length > 0;
  return <div className="subject-chart">
    <div className="subject-chart-heading">
      <div><h4>Quiz marks</h4><p>{hasAttempts ? `Last ${quizMarks.length} ${quizMarks.length === 1 ? 'attempt' : 'attempts'} · pass mark ${passMark}/${maxScore}` : `Pass mark ${passMark}/${maxScore}`}</p></div>
      {bestScore !== null && <strong>Best {bestScore}/{maxScore}</strong>}
    </div>
    {hasAttempts ? <>
      <div className="subject-chart-plot" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={quizMarks} margin={{ top: 21, right: 12, left: 0, bottom: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
            <XAxis dataKey="attempt" tickFormatter={(attempt) => `#${attempt}`} tick={axisTick} tickLine={false} axisLine={false} />
            <YAxis domain={[0, maxScore]} tickCount={maxScore + 1} allowDecimals={false} tick={axisTick} width={22} tickLine={false} axisLine={false} />
            <Tooltip labelFormatter={(attempt) => `Attempt ${attempt}`} cursor={{ fill: 'var(--surface-soft)' }} />
            <ReferenceLine y={passMark} stroke="var(--muted)" strokeDasharray="5 4" />
            <Bar dataKey="score" name="Marks" maxBarSize={26} minPointSize={2} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {quizMarks.map(({ attempt, score }) => <Cell key={attempt} fill={score >= passMark ? passColor : attemptColor} />)}
              <LabelList dataKey="score" position="top" fill="var(--ink)" fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="activity-details">
        <summary>View quiz marks</summary>
        <table><caption className="sr-only">{subject.title} quiz marks</caption>
          <thead><tr><th scope="col">Attempt</th><th scope="col">Date</th><th scope="col">Marks</th><th scope="col">Result</th></tr></thead>
          <tbody>{quizMarks.map(({ attempt, date, score }) => <tr key={attempt}>
            <th scope="row">#{attempt}</th><td>{labelDate(date, attemptDateLabel)}</td><td>{score}/{maxScore}</td><td>{score >= passMark ? 'Passed' : 'Below pass'}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </> : <div className="subject-quiz-empty">
      <p>No quiz attempts yet.</p>
      {!classroom.archived && <Link className="text-link" to={`/classrooms/${id}/quiz`} aria-label={`Take ${subject.title} quiz`}>Take quiz</Link>}
    </div>}
  </div>;
}

export function SubjectAnalytics({ classrooms, quizPassMark }: Pick<Dashboard, 'classrooms' | 'quizPassMark'>) {
  return <section className="subject-analytics" aria-labelledby="subject-analytics-heading">
    <div className="section-heading"><h2 id="subject-analytics-heading">Progress by subject</h2></div>
    <div className="subject-analytics-list">{classrooms.map((classroom) => {
      const { id, subject, archived, isComplete } = classroom;
      return <article className="panel subject-analytics-card" id={`subject-${id}`} key={id} aria-labelledby={`subject-${id}-heading`}>
        <header className="subject-analytics-title">
          <h3 id={`subject-${id}-heading`}>{subject.title}</h3>
          {(archived || isComplete) && <span>{archived ? 'Archived' : 'Completed'}</span>}
        </header>
        <div className="subject-charts">
          <LessonProgress classroom={classroom} />
          <QuizMarks classroom={classroom} passMark={quizPassMark} />
        </div>
      </article>;
    })}</div>
  </section>;
}
