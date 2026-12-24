import { ChevronDown, ClipboardCheck } from 'lucide-react';
import type { Dashboard } from './api';

const dateLabel = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const quizLength = 3;

export default function QuizResults({ classrooms, quizPassMark }: Pick<Dashboard, 'classrooms' | 'quizPassMark'>) {
  return <section className="panel quiz-results" aria-labelledby="quiz-results-heading">
    <div className="section-heading">
      <div><h2 id="quiz-results-heading">Quiz results</h2><p>Latest score for each quiz you’ve taken</p></div>
      <span className="heading-icon"><ClipboardCheck size={20} aria-hidden="true" /></span>
    </div>
    <ul className="quiz-results-list">
      {classrooms.map(({ id, subject, quizMarks }) => {
        const latest = quizMarks.at(-1);
        if (!latest) return null;
        const passed = latest.score >= quizPassMark;
        return <li key={id}>
          <details className="quiz-history">
            <summary>
              <span className="quiz-result-title">{subject.title}</span>
              <span className="quiz-result-score">{latest.score}/{quizLength}</span>
              <span className={passed ? 'quiz-result-pass' : 'quiz-result-retry'}>{passed ? 'Passed' : 'Below pass'}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <table>
              <caption className="sr-only">{subject.title} quiz marks</caption>
              <thead><tr><th scope="col">Attempt</th><th scope="col">Date</th><th scope="col">Score</th><th scope="col">Result</th></tr></thead>
              <tbody>{quizMarks.map(({ attempt, date, score }) => <tr key={attempt}>
                <th scope="row">{attempt}</th><td>{dateLabel.format(new Date(`${date}T00:00:00Z`))}</td>
                <td>{score}/{quizLength}</td><td>{score >= quizPassMark ? 'Passed' : 'Below pass'}</td>
              </tr>)}</tbody>
            </table>
          </details>
        </li>;
      })}
    </ul>
  </section>;
}
