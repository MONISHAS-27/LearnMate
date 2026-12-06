import { StrictMode, Suspense, lazy, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, BookOpen, BookOpenCheck, Braces,
  Check, ChevronRight, CircleCheck, Clock3, CodeXml, ExternalLink, GraduationCap, LayoutDashboard,
  LibraryBig, ListChecks, Plus, Sparkles, Target, Terminal, Trophy,
} from 'lucide-react';
import { api, type Classroom, type Dashboard, type Detail, type QuizResult, type StudyPlan, type Subject } from './api';
import './style.css';

const Activity = lazy(() => import('./activity'));

const courseIcons = {
  python: Terminal, java: Braces, html: CodeXml, css: Braces, javascript: CodeXml, dsa: Braces,
  aptitude: Target, 'tnpsc-4': GraduationCap, 'tnpsc-2': GraduationCap, 'tnpsc-2a': GraduationCap,
};

function CourseIcon({ id }: { id: string }) {
  const Icon = courseIcons[id as keyof typeof courseIcons] ?? BookOpen;
  return <span className={`course-icon icon-${id}`}><Icon size={21} aria-hidden="true" /></span>;
}

function useData<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api<T>(path).then(
      (data) => { if (active) setState({ path, data }); },
      (error: Error) => { if (active) setState({ path, error: error.message }); },
    );
    return () => { active = false; };
  }, [path, version]);
  return {
    ...(state.path === path ? state : { path }),
    retry: () => { setState({ path }); setVersion((value) => value + 1); },
    update: (data: T) => setState({ path, data }),
  };
}

function Notice({ error, retry }: { error?: string; retry?: () => void }) {
  if (!error) return <p className="notice" role="status">Loading…</p>;
  return <div className="notice" role="alert"><p>{error}</p>{retry && <button className="button secondary" onClick={retry}>Try again</button>}</div>;
}

function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return <>
    <a className="skip" href="#main-content">Skip to content</a>
    <header className="topbar">
      <div className="topbar-inner">
        <Link to="/" className="brand" aria-label="LearnMate AI home">
          <span className="brand-icon"><BookOpen size={21} aria-hidden="true" /></span>
          <span>LearnMate<span className="brand-accent"> AI</span></span>
        </Link>
        <nav aria-label="Main navigation">
          <NavLink to="/" end><LayoutDashboard size={17} /> Dashboard</NavLink>
          <NavLink to="/courses"><LibraryBig size={17} /> Courses</NavLink>
        </nav>
        <Link className="button secondary top-action" to="/courses"><Plus size={16} /> New classroom</Link>
      </div>
    </header>
    <main id="main-content" className="page">{children}</main>
    <footer className="footer"><BookOpen size={15} /> LearnMate AI</footer>
  </>;
}

function ClassroomCard({ classroom }: { classroom: Classroom }) {
  const href = `/classrooms/${classroom.id}`;
  const progress = classroom.completedIds.length;
  const next = classroom.nextLessonId ? `${href}/lessons/${classroom.nextLessonId}` : classroom.isComplete ? href : `${href}/quiz`;
  return <article className="panel classroom-card">
    <CourseIcon id={classroom.subject.id} />
    <div className="classroom-info"><Link to={href} className="title-link">{classroom.subject.title}</Link><p>{progress} of {classroom.totalLessons} lessons{classroom.bestScore !== null && ` · Quiz ${classroom.bestScore}/3`}</p>
      <progress aria-label={`${classroom.subject.title} lessons completed`} value={progress} max={classroom.totalLessons} /></div>
    <Link className="button secondary" to={next}>{classroom.isComplete ? 'Review' : 'Continue'} <ChevronRight size={16} /></Link>
  </article>;
}

function DashboardPage() {
  const { data, error, retry } = useData<Dashboard>('/dashboard');
  const lessons = data?.classrooms.reduce((total, item) => total + item.completedIds.length, 0) ?? 0;
  const quizzes = data?.classrooms.filter(({ bestScore }) => bestScore !== null && bestScore >= 2).length ?? 0;
  return <>
    <div className="page-heading"><h1>Learning dashboard</h1><p>Pick up where you left off and see how far you’ve come.</p></div>
    <section className="hero">
      <div className="hero-copy"><span className="hero-tag"><Sparkles size={15} /> AI Study Planner</span>
        <h2>Make time to learn.</h2><p>Choose a course and get a study plan that fits your goal and daily schedule.</p>
        <Link className="button primary" to="/courses">Explore courses <ArrowRight size={17} /></Link>
      </div>
      <div className="hero-art" aria-hidden="true">
        <div className="art-ring ring-outer" /><div className="art-ring ring-inner" />
        <span className="art-star star-top"><Sparkles size={34} /></span>
        <span className="art-star star-bottom"><Check size={28} /></span>
        <span className="art-paper"><BookOpen size={76} strokeWidth={1.3} /><i /><i /></span>
        <span className="art-dot" />
      </div>
    </section>
    {!data ? <Notice error={error} retry={retry} /> : <>
      <div className="stats">
        {[[LibraryBig, data.classrooms.length, 'Classrooms'], [BookOpenCheck, lessons, 'Lessons completed'], [Trophy, quizzes, 'Quizzes passed']].map(([Icon, value, label], index) => {
          const Glyph = Icon as typeof LibraryBig;
          return <div className="panel stat" key={String(label)}><span className={`stat-icon stat-${index}`}><Glyph size={20} /></span>
            <div><strong>{String(value)}</strong><span>{String(label)}</span></div></div>;
        })}
      </div>
      <div className="dashboard-grid">
        <section aria-labelledby="classrooms-heading">
          <div className="section-heading"><h2 id="classrooms-heading">My classrooms</h2><Link className="text-link" to="/courses">Browse courses <ArrowRight size={15} /></Link></div>
          {data.classrooms.length ? <div className="list">{data.classrooms.map((classroom) => <ClassroomCard key={classroom.id} classroom={classroom} />)}</div> :
            <div className="panel empty-classrooms"><span className="heading-icon"><BookOpen size={24} /></span><h3>No classrooms yet</h3>
              <p>Choose a subject to start your first roadmap.</p><Link className="button secondary" to="/courses"><Plus size={16} /> Start a classroom</Link></div>}
        </section>
        <Suspense fallback={<p className="notice" role="status">Loading activity…</p>}><Activity days={data.days} /></Suspense>
      </div>
    </>}
  </>;
}

function ClassroomForm({ subject, cancel }: { subject: Subject; cancel: () => void }) {
  const navigate = useNavigate();
  const [goal, setGoal] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const classroom = await api<Classroom>('/classrooms', { method: 'POST', body: { subjectId: subject.id, goal, dailyMinutes: minutes } });
      navigate(`/classrooms/${classroom.id}`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <form className="panel create-form" onSubmit={submit} aria-labelledby="create-heading">
    <div className="section-heading"><h2 id="create-heading">Start {subject.title}</h2><CourseIcon id={subject.id} /></div>
    <label htmlFor="goal">What do you want to learn?</label>
    <textarea autoFocus required minLength={3} maxLength={240} id="goal" value={goal} onChange={(event) => setGoal(event.target.value)} placeholder="For example, learn enough to solve beginner exercises" />
    <label htmlFor="minutes">Daily study time</label>
    <select id="minutes" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
      {[15, 30, 45].map((value) => <option key={value} value={value}>{value} minutes</option>)}
    </select>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button type="button" className="button secondary" onClick={cancel} disabled={busy}>Cancel</button>
      <button className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create classroom'} <ArrowRight size={16} /></button></div>
  </form>;
}

function CoursesPage() {
  const catalog = useData<Subject[]>('/subjects');
  const classrooms = useData<Classroom[]>('/classrooms');
  const [selected, setSelected] = useState<Subject | null>(null);
  const [category, setCategory] = useState('All courses');
  const categories = ['All courses', 'Programming', 'Web development', 'Quantitative skills', 'Exam preparation'];
  return <>
    <div className="page-heading"><h1>Explore courses</h1><p>Choose a subject to start a three-lesson roadmap.</p></div>
    {selected && <ClassroomForm key={selected.id} subject={selected} cancel={() => setSelected(null)} />}
    {!catalog.data || !classrooms.data ? <Notice error={catalog.error ?? classrooms.error} retry={() => { catalog.retry(); classrooms.retry(); }} /> : <>
      <div className="filters" aria-label="Course categories">{categories.map((value) => <button key={value} className="filter" aria-pressed={value === category} onClick={() => setCategory(value)}>{value}</button>)}</div>
      <div className="catalog">{catalog.data.filter((subject) => category === 'All courses' || subject.category === category).map((subject) => {
        const classroom = classrooms.data?.find((entry) => entry.subject.id === subject.id);
        return <article className="panel course-card" key={subject.id}>
          <div className="course-top"><CourseIcon id={subject.id} /><span>{subject.category}</span></div>
          <h2>{subject.title}</h2><p>{subject.description}</p>
          <div className="course-footer"><span><BookOpen size={15} /> 3 lessons</span>
            {classroom ? <Link className="text-link" to={`/classrooms/${classroom.id}`}>Open classroom <ChevronRight size={16} /></Link> :
              <button className="text-link" onClick={() => { setSelected(subject); window.scrollTo(0, 0); }} aria-label={`Start ${subject.title}`}>Start course <ChevronRight size={16} /></button>}
          </div>
        </article>;
      })}</div>
    </>}
  </>;
}

function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="back-link"><ArrowLeft size={16} /> {children}</Link>;
}

function ClassroomPage() {
  const { id } = useParams();
  const detail = useData<Detail>(`/classrooms/${id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!detail.data) return <><BackLink to="/">Dashboard</BackLink><Notice error={detail.error} retry={detail.retry} /></>;
  const classroom = detail.data;
  async function generate() {
    setBusy(true);
    setError('');
    try {
      const plan = await api<StudyPlan>(`/classrooms/${id}/study-plan`, { method: 'POST' });
      detail.update({ ...classroom, plan });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <>
    <BackLink to="/">Dashboard</BackLink>
    <div className="page-heading course-heading"><CourseIcon id={classroom.subject.id} /><div><h1>{classroom.subject.title}</h1><p>{classroom.goal}</p></div></div>
    <div className="classroom-grid">
      <section className="panel roadmap">
        <div className="section-heading"><div><h2>Roadmap</h2><p>{classroom.completedIds.length} of {classroom.totalLessons} lessons complete</p></div><span className="heading-icon"><ListChecks size={21} /></span></div>
        <ol className="roadmap-list">{classroom.lessons.map((lesson, index) => {
          const completed = classroom.completedIds.includes(lesson.id);
          return <li key={lesson.id}><Link to={`lessons/${lesson.id}`}>
            <span className={`roadmap-step ${completed ? 'done' : ''}`}>{completed ? <Check size={17} /> : index + 1}</span>
            <span><strong>{lesson.title}</strong><small>{completed ? 'Completed' : classroom.nextLessonId === lesson.id ? 'Up next' : 'Lesson'}</small></span>
            <ChevronRight size={19} />
          </Link></li>;
        })}</ol>
        <div className="quiz-line"><div><h3>Course quiz</h3><p>{classroom.bestScore === null ? '3 questions' : `Best score: ${classroom.bestScore}/3`}</p></div><Link className="button secondary" to="quiz">{classroom.bestScore === null ? 'Take quiz' : 'Retake quiz'} <ArrowRight size={15} /></Link></div>
      </section>
      <section className="panel planner">
        <div className="section-heading"><div><h2>Study plan</h2><p><Clock3 size={15} /> {classroom.dailyMinutes} minutes per day</p></div><span className="heading-icon"><Sparkles size={22} /></span></div>
        {classroom.isComplete ? <div className="success" role="status"><CircleCheck size={20} /> You’ve completed this course.</div> : <>
          {classroom.plan ? <>
            <p className="plan-source" role="status">{classroom.plan.source === 'ai' ? 'AI-generated plan' : 'Built-in plan'}</p>
            <ol className="plan-list">{classroom.plan.steps.map((step, index) => <li key={index}><span>{step.minutes} min</span><div><p>{step.task}</p><Link className="text-link" to={classroom.nextLessonId ? `lessons/${step.lessonId}` : 'quiz'}>{classroom.nextLessonId ? 'Open lesson' : 'Open quiz'} <ChevronRight size={14} /></Link></div></li>)}</ol>
          </> : <p className="planner-description">Get a short study session based on your goal and progress.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="button primary" disabled={busy} onClick={generate}><Sparkles size={17} /> {busy ? 'Generating…' : classroom.plan ? 'Refresh study plan' : 'Generate study plan'}</button>
        </>}
      </section>
    </div>
  </>;
}

function LessonPage() {
  const { id, lessonId } = useParams();
  const detail = useData<Detail>(`/classrooms/${id}`);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const root = `/classrooms/${id}`;
  if (!detail.data) return <><BackLink to={root}>Classroom</BackLink><Notice error={detail.error} retry={detail.retry} /></>;
  const classroom = detail.data;
  const lesson = classroom.lessons.find((item) => item.id === lessonId);
  if (!lesson) return <><BackLink to={root}>Classroom</BackLink><Notice error="Lesson not found." /></>;
  const completed = classroom.completedIds.includes(lesson.id);
  const next = classroom.lessons[classroom.lessons.indexOf(lesson) + 1];
  const nextPath = next ? `${root}/lessons/${next.id}` : `${root}/quiz`;
  async function complete() {
    setBusy(true);
    setError('');
    try {
      const progress = await api<Classroom>(`/classrooms/${id}/lessons/${lessonId}/completion`, { method: 'PUT' });
      detail.update({ ...classroom, ...progress });
      navigate(nextPath);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="reading-page">
    <BackLink to={root}>{classroom.subject.title} roadmap</BackLink>
    <div className="page-heading"><h1>{lesson.title}</h1><p>Lesson {classroom.lessons.indexOf(lesson) + 1} of {classroom.lessons.length}{completed && ' · Completed'}</p></div>
    <article className="panel lesson">
      <h2>Overview</h2><p>{lesson.explanation}</p>
      <h2>Worked example</h2><pre><code>{lesson.example}</code></pre>
      <h2>Practice</h2><p>{lesson.practice}</p>
      <a className="text-link" href={classroom.source.url} target="_blank" rel="noreferrer">{classroom.source.label} <ExternalLink size={15} /></a>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">{completed ? <Link className="button primary" to={nextPath}>{next ? 'Next lesson' : 'Go to quiz'} <ArrowRight size={16} /></Link> :
        <button className="button primary" onClick={complete} disabled={busy}>{busy ? 'Saving…' : 'Mark complete and continue'} <ArrowRight size={16} /></button>}</div>
    </article>
  </div>;
}

function QuizPage() {
  const { id } = useParams();
  const detail = useData<Detail>(`/classrooms/${id}`);
  const [answers, setAnswers] = useState<number[]>([-1, -1, -1]);
  const [result, setResult] = useState<QuizResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const root = `/classrooms/${id}`;
  if (!detail.data) return <><BackLink to={root}>Classroom</BackLink><Notice error={detail.error} retry={detail.retry} /></>;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setResult(await api<QuizResult>(`/classrooms/${id}/quiz-attempts`, { method: 'POST', body: { answers } }));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="reading-page">
    <BackLink to={root}>{detail.data.subject.title} roadmap</BackLink>
    <div className="page-heading"><h1>{detail.data.subject.title} quiz</h1><p>Answer at least two questions correctly to pass.</p></div>
    <form onSubmit={submit} className="panel quiz-form">
      {result && <div className={`result ${result.passed ? 'success' : ''}`} role="status"><strong>{result.score}/3 correct · {result.passed ? 'Passed' : 'Keep practicing'}</strong></div>}
      {detail.data.lessons.map(({ id: lessonId, question }, index) => <fieldset key={lessonId} disabled={busy || Boolean(result)}>
        <legend>{index + 1}. {question.text}</legend>
        {question.choices.map((choice, choiceIndex) => <label className="choice" key={choice}><input type="radio" name={lessonId} required
          checked={answers[index] === choiceIndex} onChange={() => setAnswers((current) => current.map((answer, position) => position === index ? choiceIndex : answer))} />{choice}</label>)}
        {result && <p className="feedback"><strong>{result.feedback[index].correct ? 'Correct' : `Correct answer: ${result.feedback[index].correctChoice}`}</strong> · {result.feedback[index].explanation}</p>}
      </fieldset>)}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">{result ? <>
        <button className="button secondary" type="button" onClick={() => { setResult(undefined); setAnswers([-1, -1, -1]); }}>Try again</button>
        <Link className="button primary" to="/">View dashboard <ArrowRight size={16} /></Link>
      </> : <button className="button primary" disabled={busy}>{busy ? 'Grading…' : 'Submit quiz'} <ArrowRight size={16} /></button>}</div>
    </form>
  </div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><Shell>
  <Routes>
    <Route path="/" element={<DashboardPage />} />
    <Route path="/courses" element={<CoursesPage />} />
    <Route path="/classrooms/:id" element={<ClassroomPage />} />
    <Route path="/classrooms/:id/lessons/:lessonId" element={<LessonPage />} />
    <Route path="/classrooms/:id/quiz" element={<QuizPage />} />
    <Route path="*" element={<><h1>Page not found</h1><BackLink to="/">Dashboard</BackLink></>} />
  </Routes>
</Shell></BrowserRouter></StrictMode>);
