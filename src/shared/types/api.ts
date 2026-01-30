export type InitResponse = {
  type: 'init';
  postId: string;
  count: number;
  username: string;
};

export type IncrementResponse = {
  type: 'increment';
  postId: string;
  count: number;
};

export type DecrementResponse = {
  type: 'decrement';
  postId: string;
  count: number;
};

// Pikaluku Game Types
export type RedditPost = {
  id: string;
  title: string;
  content: string;
  subreddit: string;
  author: string;
  url: string;
  completed?: boolean;
};

export type QuizData = {
  question: string;
  correctAnswer: string;
};

export type GameStats = {
  wpm: number;
  accuracy: number;
  correct: boolean;
  xpEarned: number;
};

export type LeaderboardEntry = {
  username: string;
  score: number;
  wpm: number;
  timestamp: number;
};

export type GetTILPostsResponse = {
  type: 'til-posts';
  posts: RedditPost[];
};

export type GenerateQuizResponse = {
  type: 'quiz';
  quizData: QuizData;
  source?: 'ai' | 'heuristic' | 'cache';
  debug?: string;
};

export type VerifyAnswerRequest = {
  userAnswer: string;
  correctAnswer: string;
  question: string;
};

export type VerifyAnswerResponse = {
  type: 'verify';
  correct: boolean;
  confidence: number; // 0-1 semantic match confidence
};

export type SubmitScoreRequest = {
  wpm: number;
  accuracy: number;
  correct: boolean;
  postId: string;
};

export type SubmitScoreResponse = {
  type: 'score-submit';
  success: boolean;
  stats: GameStats;
  rank: number;
};

export type GetLeaderboardResponse = {
  type: 'leaderboard';
  entries: LeaderboardEntry[];
  userRank: number; // 0 if not found or not authenticated
};
