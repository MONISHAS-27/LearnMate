import { z } from 'zod';
import content from './curriculum.json';

const text = z.string().trim().min(1);
const questionSchema = z.object({
  text,
  choices: z.tuple([text, text, text]),
  answer: z.number().int().min(0).max(2),
  explanation: text,
}).refine(({ choices }) => new Set(choices).size === choices.length);

const lessonSchema = z.object({ id: text, title: text, explanation: text, example: text, practice: text, question: questionSchema });
const subjectSchema = z.object({
  id: text, title: text, category: text, description: text,
  source: z.object({ label: text, url: z.url({ protocol: /^https$/ }) }),
  lessons: z.array(lessonSchema).length(3),
}).refine(({ lessons }) => new Set(lessons.map(({ id }) => id)).size === lessons.length);

export const subjects = z.array(subjectSchema).length(10)
  .refine((items) => new Set(items.map(({ id }) => id)).size === items.length).parse(content);
type CatalogSubject = z.infer<typeof subjectSchema>;
export type CourseQuestion = z.infer<typeof questionSchema>;
export interface LessonGuide {
  sections: { heading: string; explanation: string; points: { label: string; detail: string }[] }[];
  exampleSteps: string[];
  practiceSteps: string[];
  check: string;
}
export type CourseLesson = Omit<z.infer<typeof lessonSchema>, 'question'> & {
  question?: CourseQuestion;
  guide?: LessonGuide;
  referenceUrls?: string[];
};
export interface CourseModule { title: string; outcome: string; lessonIds: string[] }
export interface CourseTopic { id: string; title: string; parentId: string | null; sections?: string[] }
export type CustomSubject = Omit<CatalogSubject, 'source' | 'lessons'> & {
  source: null;
  catalogSubjectId?: string;
  lessons: CourseLesson[];
  modules?: CourseModule[];
  roadmap?: CourseTopic[];
  detailedRoadmap?: boolean;
  batchStart?: number;
  quiz?: { lessonId: string; question: CourseQuestion }[];
  quizAfterAttemptId?: number | string;
};
export type Subject = CatalogSubject | CustomSubject;

export function subjectSummary({ id, title, category, description }: Subject) {
  return { id, title, category, description };
}
