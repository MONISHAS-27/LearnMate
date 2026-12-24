export interface Subject {
  id: string;
  title: string;
  category: string;
  description: string;
}
export interface Classroom {
  id: string;
  subject: Subject;
  catalogSubjectId: string | null;
  goal: string;
  dailyMinutes: number;
  archived: boolean;
  draft: boolean;
  completedIds: string[];
  totalLessons: number;
  bestScore: number | null;
  nextLessonId: string | null;
  nextBatchReady: boolean;
  isComplete: boolean;
}
interface LessonTitle {
  id: string;
  title: string;
}
export type Lesson = LessonTitle & ({ locked: true } | {
  locked: false; explanation: string; example: string; practice: string;
  hasReferences: boolean;
  guide?: {
    sections: { heading: string; explanation: string; points: { label: string; detail: string }[] }[];
    exampleSteps: string[];
    practiceSteps: string[];
    check: string;
  };
});
export interface LessonReference { title: string; url: string }
export interface CourseModule { title: string; outcome: string; lessonIds: string[] }
export interface CourseTopic { id: string; title: string; parentId: string | null }
export interface StudyPlan {
  source: 'ai' | 'built-in';
  steps: { lessonId: string; task: string; minutes: number }[];
}
export interface Detail extends Classroom {
  source: { label: string; url: string } | null;
  reference: { label: string; url: string } | null;
  aiAvailable: boolean;
  lessons: Lesson[];
  modules: CourseModule[] | null;
  roadmap: CourseTopic[] | null;
  batchStart: number;
  nextBatchSize: number;
  canReplan: boolean;
  quizLocked: boolean;
  quiz: { lessonId: string; title: string; question: { text: string; choices: string[] } }[];
  plan: StudyPlan | null;
}
export interface QuizResult {
  score: number;
  passed: boolean;
  feedback: { correct: boolean; correctChoice: string; explanation: string }[];
}
export interface ActivityDay { date: string; lessons: number; quizzes: number }
export interface DashboardClassroom extends Classroom {
  lessonProgress: { date: string; completed: number; completedOnDay: number }[];
  quizMarks: { date: string; attempt: number; score: number }[];
}
export interface Dashboard { classrooms: DashboardClassroom[]; days: ActivityDay[]; quizPassMark: number }
export interface DiaryDayCount { day: string; count: number }
export type DiaryFormat = { insert: string; attributes?: { bold?: true; italic?: true; list?: 'bullet' | 'ordered' } }[];
export interface DiaryEntry {
  id: string;
  title?: string;
  note: string;
  format?: DiaryFormat;
  reminderTime: string | null;
  reminderSent: boolean;
}
export interface DiaryEntrySummary { id: string; day: string; title: string }

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, options?: { method: 'POST' | 'PUT' | 'DELETE'; body?: object }): Promise<T> {
  const response = await fetch(`/api${path}`, options && {
    method: options.method,
    headers: { 'Content-Type': 'application/json' },
    body: options.method === 'DELETE' ? undefined : JSON.stringify(options.body ?? {}),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(body?.message ?? 'Something went wrong. Try again.', response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
