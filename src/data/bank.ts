import bankJson from "./question-bank.json";

export interface Question {
  id: string;
  source: string;
  page: number;
  /** Exam points — only set on last year's final-exam questions. */
  points?: number;
  instruction: string;
  prompt_latex: string;
  last_step_choices: string[];
  correct_index: number;
  expected_final_latex: string;
  checkpoints: string[];
  hint: string;
}

export interface Lesson {
  id: string;
  title: string;
  sourcePages: string;
  questions: Question[];
}

interface Bank {
  subject: string;
  source: string;
  excluded: string;
  totalQuestions: number;
  lessons: Lesson[];
}

export const BANK = bankJson as Bank;
export const LESSONS = BANK.lessons;
export const TOTAL_QUESTIONS = LESSONS.reduce((n, l) => n + l.questions.length, 0);
