export type QuestionType = 'mcq' | 'true_false' | 'fill_in' | 'basic';
export type BloomLevel = 1 | 2 | 3 | 4;
export type CardState = 'new' | 'learning' | 'review' | 'relearning';
export type FilterType = 'course' | 'module' | 'note' | 'search' | 'chat_session' | 'all';

export interface QuizOption {
    text: string;
    is_correct: boolean;
}

export const BLOOM_NAMES: Record<BloomLevel, string> = {
    1: 'Remember',
    2: 'Understand',
    3: 'Apply',
    4: 'Analyze',
};

export const BLOOM_DESCRIPTIONS: Record<BloomLevel, string> = {
    1: 'Recall facts, definitions, and basic terminology',
    2: 'Explain concepts in your own words, compare and contrast ideas',
    3: 'Use knowledge to solve problems or apply to new situations',
    4: 'Break down information, identify patterns, evaluate evidence',
};

// question types appropriate for each bloom level
export const BLOOM_QUESTION_TYPES: Record<BloomLevel, QuestionType[]> = {
    // repeats weight the random pick: true/false is a coin flip, so keep it rare
    1: ['mcq', 'mcq', 'mcq', 'true_false'],
    2: ['mcq', 'mcq', 'fill_in', 'true_false'],
    3: ['mcq', 'fill_in'],
    4: ['mcq', 'fill_in'],
};

export interface QuizQuestion {
    id: string;
    user_id: string;
    note_id: string;
    chunk_id: string | null;
    question_type: QuestionType;
    bloom_level: BloomLevel;
    question_text: string;
    options: QuizOption[] | null;
    correct_answer: string;
    explanation: string;
}

/**
 * The client-facing question shape for an active session. It intentionally
 * excludes database ownership fields and includes the card used for reviews.
 */
export interface QuizSessionQuestion extends Pick<
    QuizQuestion,
    | 'id'
    | 'question_type'
    | 'bloom_level'
    | 'question_text'
    | 'options'
    | 'correct_answer'
    | 'explanation'
> {
    card_id: string;
}

export interface QuizSessionProgress {
    answered: number;
    total: number;
    correct: number;
}

export interface QuizStreakResult {
    advanced: boolean;
    current_streak: number;
    newMilestone: number | null;
}

export interface QuizSessionStartResponse {
    generationWarning?: string;
    sessionId: string;
    totalQuestions: number;
    cardIds: string[];
    currentIndex: number;
    question: QuizSessionQuestion | null;
}

export interface QuizSessionResumeResponse {
    cardIds: string[];
    currentIndex: number;
    answeredCount: number;
    correct_count: number;
    completed: boolean;
    question: QuizSessionQuestion | null;
}

export interface QuizCardResponse {
    question: QuizSessionQuestion;
}

export interface QuizAnswerResponse {
    success: boolean;
    // true when this card was already answered and nothing was rescheduled
    duplicate: boolean;
    wasCorrect: boolean;
    nextQuestion: QuizSessionQuestion | null;
    fatigueWarning: boolean;
    isLeech: boolean;
    streakResult: QuizStreakResult | null;
    sessionProgress: QuizSessionProgress;
}

export interface UserStreak {
    user_id: string;
    current_streak: number;
    longest_streak: number;
    last_review_date: string | null;
    total_review_days: number;
    streak_milestones: { days: number; reached_at: string }[];
}

// a chunk with this many skip or parse strikes is no longer offered for generation
export const QUIZ_GENERATION_MAX_FAILURES = 2;

// session config defaults
export const SESSION_DEFAULTS = {
    maxQuestions: 10,
    leechThreshold: 4,
    fatigueThreshold: 0.4, // 40% wrong triggers fatigue warning
    weightDue: 0.7,
    weightNew: 0.2,
    weightRetention: 0.1,
    // questions answered in one session before the day counts toward the
    // streak, capped at the session length so short sessions still count
    minStreakRound: 10,
};

export interface QuizDashboardSummary {
    dueCount: number;
    totalCards: number;
    mastery: number;
    reviewedToday: number;
    weekAccuracy: number;
    currentStreak: number;
    longestStreak: number;
    hasContent: boolean;
}

export interface QuizDashboardCourse {
    courseId: string;
    courseName: string;
    totalCards: number;
    dueCount: number;
    mastery: number;
    isActive: boolean;
}
