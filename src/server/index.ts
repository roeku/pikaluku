import express from 'express';
import {
  InitResponse,
  IncrementResponse,
  DecrementResponse,
  GenerateQuizResponse,
  VerifyAnswerRequest,
  VerifyAnswerResponse,
  SubmitScoreRequest,
  SubmitScoreResponse,
  GetLeaderboardResponse,
  RedditPost,
  GameStats,
  LeaderboardEntry,
  QuizData,
} from '../shared/types/api';
import { redis, reddit, createServer, context, getServerPort, settings } from '@devvit/web/server';
import { createPost } from './core/post';
import { GoogleGenAI, Schema, Type } from '@google/genai';

const app = express();

const GEMINI_MODEL = 'gemini-3-flash-preview';
const AI_RATE_LIMIT_PER_MIN = 8; // soft cap to avoid free-tier 20/min limit
const AI_BLOCK_KEY = 'pikaluku:ai:block-until'; // timestamp (ms)
const AI_MINUTE_COUNT_KEY = 'pikaluku:ai:minute-count';

// Graceful AI usage control
async function aiPermit(): Promise<boolean> {
  try {
    const blockUntilStr = await redis.get(AI_BLOCK_KEY);
    const now = Date.now();
    if (blockUntilStr) {
      const blockUntil = parseInt(blockUntilStr);
      if (!Number.isNaN(blockUntil) && now < blockUntil) {
        return false;
      }
    }
    // Increment minute counter with TTL
    const count = await redis.incrBy(AI_MINUTE_COUNT_KEY, 1);
    if (count === 1) {
      // first increment: set TTL of 60s
      await redis.expire(AI_MINUTE_COUNT_KEY, 60);
    }
    if (count > AI_RATE_LIMIT_PER_MIN) {
      return false;
    }
    return true;
  } catch (e) {
    console.warn('aiPermit check failed, allowing AI by default:', e);
    return true;
  }
}

async function aiBackoff(ms: number): Promise<void> {
  const until = Date.now() + Math.max(1000, ms);
  try {
    await redis.set(AI_BLOCK_KEY, until.toString());
  } catch (e) {
    console.warn('Failed to set AI backoff:', e);
  }
}

function parseRetryMillis(err: unknown): number {
  const defaultMs = 60000; // 60s
  if (err && typeof err === 'object') {
    const msg = (err as any).message || '';
    const text = String(msg);
    const m = text.match(/retry in\s+([0-9.]+)s/i);
    if (m) {
      const seconds = parseFloat(m[1]);
      if (!Number.isNaN(seconds)) return Math.min(5 * 60_000, Math.max(5_000, seconds * 1000));
    }
    // Gemini error payload sometimes at err.error.message
    const nested = (err as any).error?.message;
    if (nested && typeof nested === 'string') {
      const m2 = nested.match(/retry in\s+([0-9.]+)s/i);
      if (m2) {
        const seconds = parseFloat(m2[1]);
        if (!Number.isNaN(seconds)) return Math.min(5 * 60_000, Math.max(5_000, seconds * 1000));
      }
    }
  }
  return defaultMs;
}

// Helper to handle AI timeouts
const withTimeout = <T>(promise: Promise<T>, ms: number, fallbackErrorMsg: string): Promise<T> => {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(fallbackErrorMsg)), ms)),
  ]);
};

// Helper: Get AI Client safely (supports both Devvit Settings and local .env)
async function getAIClient(): Promise<GoogleGenAI> {
  let apiKey = process.env.API_KEY;

  try {
    // Try fetching from Devvit settings if available
    const secretKey = await settings.get('API_KEY');
    console.log('Settings API returned:', secretKey ? '[REDACTED]' : 'null/undefined');
    if (secretKey && typeof secretKey === 'string') {
      apiKey = secretKey;
    }
  } catch (e) {
    console.warn('Could not fetch API_KEY from settings:', e);
  }

  if (!apiKey) {
    console.error('API_KEY is missing from both settings and environment variables');
    throw new Error('API_KEY is missing');
  }

  console.log('AI Client initialized successfully');
  return new GoogleGenAI({ apiKey });
}

// Middleware for JSON body parsing
app.use(express.json());
// Middleware for URL-encoded body parsing
app.use(express.urlencoded({ extended: true }));
// Middleware for plain text body parsing
app.use(express.text());

const router = express.Router();

// Redis helpers for user completion tracking using sorted sets
// Completed posts stored as sorted set with score 0 (lexicographic order)
const getCompletedKey = (username: string) => `pikaluku:user:${username}:completed`;

async function hasCompletedPost(username: string, postId: string): Promise<boolean> {
  const key = getCompletedKey(username);
  try {
    const score = await redis.zScore(key, postId);
    return score !== null && score !== undefined;
  } catch (err) {
    console.warn('Error checking completion status:', err);
    return false;
  }
}

async function markPostCompleted(username: string, postId: string): Promise<void> {
  const key = getCompletedKey(username);
  try {
    // Add post to sorted set with score 0 (enables lexicographic queries)
    await redis.zAdd(key, { member: postId, score: 0 });
  } catch (err) {
    console.warn('Error marking post as completed:', err);
  }
}

async function getCompletedPostIds(username: string): Promise<string[]> {
  const key = getCompletedKey(username);
  try {
    // Fetch all completed posts (all have score 0)
    const results = await redis.zRange(key, 0, -1, { by: 'rank' });
    return results.map((r) => r.member);
  } catch (err) {
    console.warn('Error fetching completed posts:', err);
    return [];
  }
}

// ============================================
// PIKALUKU GAME API ENDPOINTS
// ============================================

// Popular subreddits with good text content for reading
const SUBREDDIT_SOURCES = [
  { name: 'tifu', displayName: "Today I F'd Up", emoji: '💥' },
  { name: 'nosleep', displayName: 'NoSleep', emoji: '👻' },
  { name: 'todayilearned', displayName: 'Today I Learned', emoji: '🧠' },
  { name: 'science', displayName: 'Science', emoji: '🔬' },
  { name: 'history', displayName: 'History', emoji: '📜' },
  { name: 'news', displayName: 'News', emoji: '📰' },
  { name: 'worldnews', displayName: 'World News', emoji: '🌍' },
];

/**
 * Get available subreddits for content selection
 */
router.get('/api/subreddits', async (_req, res): Promise<void> => {
  res.json({
    type: 'subreddits',
    subreddits: SUBREDDIT_SOURCES,
  });
});

/**
 * Get a random post from a specific subreddit
 * Does not reveal content until after selection
 */
router.post<{}, RedditPost | { status: string; message: string }>(
  '/api/random-post',
  async (req, res): Promise<void> => {
    try {
      const { subreddit } = req.body as { subreddit: string };

      if (!subreddit) {
        res.status(400).json({
          status: 'error',
          message: 'Subreddit name is required',
        });
        return;
      }

      // Verify it's a valid subreddit from our list
      const validSubreddit = SUBREDDIT_SOURCES.find((s) => s.name === subreddit);
      if (!validSubreddit) {
        res.status(400).json({
          status: 'error',
          message: 'Invalid subreddit',
        });
        return;
      }

      let username: string | null = null;
      try {
        const currentUser = await reddit.getCurrentUsername();
        username = currentUser ?? null;
      } catch (err) {
        console.warn('Warning: getCurrentUsername failed, continuing without auth context', err);
      }

      const completedIds = username ? await getCompletedPostIds(username) : [];

      // Fetch hot posts from the selected subreddit
      const posts = await reddit
        .getHotPosts({
          subredditName: subreddit,
          limit: 50,
          pageSize: 50,
        })
        .all();

      console.log(`Fetched ${posts.length} posts from r/${subreddit}`);

      // Filter posts based on basic criteria
      const filteredPosts = posts.filter((post) => {
        // Filter out removed posts, stickied posts, and completed posts
        const hasGoodTitle = post.title && post.title.length > 20;
        const notRemoved = !post.removed;
        const notStickied = !post.stickied;
        const notCompleted = !completedIds.includes(post.id);
        return hasGoodTitle && notRemoved && notStickied && notCompleted;
      });

      // Fetch full post data for each filtered post to get complete body
      const availablePosts = await Promise.all(
        filteredPosts.map(async (post) => {
          try {
            // Fetch full post data by ID
            const fullPost = await reddit.getPostById(post.id);

            // Debug the raw object for one post
            if (Math.random() < 0.1) {
              console.log(
                `DEBUG: FullPost keys for ${post.id}: ${Object.keys(fullPost).join(', ')}`
              );
              console.log(`DEBUG: body field: ${(fullPost as any).body}`);
              console.log(`DEBUG: selftext field: ${(fullPost as any).selftext}`);
            }

            // Generate content based on subreddit type
            let content = '';
            // Try to extract body using our sync helper on the FULL post object
            let body = extractPostBodySync(fullPost);

            // If empty, try checking 'body' field explicitly (Devvit Post object sometimes has it)
            if (!body && (fullPost as any).body) {
              body = (fullPost as any).body;
            }

            if (subreddit === 'todayilearned') {
              content = expandTILContent(fullPost.title);
            } else if (body && body.length > 0) {
              // For text posts (tifu, nosleep, etc), prioritize body
              content = body.substring(0, 5000);
            } else {
              // For link/short posts, expand the title a bit
              content = expandTitleContent(fullPost.title);
            }

            return {
              id: fullPost.id,
              title: fullPost.title,
              content: content,
              subreddit: subreddit,
              author: fullPost.authorName || 'anonymous',
              url: `https://reddit.com${fullPost.permalink}`,
              completed: false,
            };
          } catch (err) {
            console.warn(`Failed to fetch full post ${post.id}:`, err);
            // Fallback to initial post data if getPostById fails
            let content = '';
            const body = extractPostBodySync(post);

            if (subreddit === 'todayilearned') {
              content = expandTILContent(post.title);
            } else if (body && body.length > 0) {
              content = body.substring(0, 5000);
            } else {
              content = expandTitleContent(post.title);
            }

            return {
              id: post.id,
              title: post.title,
              content: content,
              subreddit: subreddit,
              author: post.authorName || 'anonymous',
              url: `https://reddit.com${post.permalink}`,
              completed: false,
            };
          }
        })
      );

      if (availablePosts.length === 0) {
        res.status(404).json({
          status: 'error',
          message: 'No available posts found in this subreddit. Try another!',
        });
        return;
      }

      // Randomly select a post
      const randomIndex = Math.floor(Math.random() * availablePosts.length);
      const selectedPost = availablePosts[randomIndex];

      if (!selectedPost) {
        res.status(500).json({
          status: 'error',
          message: 'Failed to select a post',
        });
        return;
      }

      console.log(`Selected random post from r/${subreddit}: ${selectedPost.id}`);

      res.json(selectedPost);
    } catch (error) {
      console.error('Error fetching random post:', error);
      res.status(500).json({
        status: 'error',
        message: 'Failed to fetch random post',
      });
    }
  }
);

/**
 * Generate a quiz question based on provided text
 * Uses AI to create contextual comprehension questions
 */
router.post<{}, GenerateQuizResponse | { status: string; message: string }>(
  '/api/generate-quiz',
  async (req, res): Promise<void> => {
    try {
      const { text, postId } = req.body as { text: string; postId?: string };

      if (!text || text.length < 50) {
        res.status(400).json({
          status: 'error',
          message: 'Text must be at least 50 characters long',
        });
        return;
      }

      if (postId && postId !== 'custom') {
        const username = await reddit.getCurrentUsername();

        if (!username) {
          res.status(401).json({
            status: 'error',
            message: 'User not authenticated',
          });
          return;
        }

        const alreadyCompleted = await hasCompletedPost(username, postId);
        if (alreadyCompleted) {
          res.status(409).json({
            status: 'already-completed',
            message: 'You already completed this post. Pick a new one!',
          });
          return;
        }
      }

      // Quiz generation with caching and AI fallback
      let quizData: { question: string; correctAnswer: string } | null = null;
      let source: 'ai' | 'heuristic' | 'cache' = 'ai';
      let debugInfo = '';

      // 1. Check cache first if postId is provided
      if (postId && postId !== 'custom') {
        try {
          const cachedQuiz = await redis.get(`pikaluku:quiz:${postId}`);
          if (cachedQuiz) {
            quizData = JSON.parse(cachedQuiz);
            source = 'cache';
          }
        } catch (e) {
          console.warn('Cache lookup failed:', e);
        }
      }

      // 2. If no cache, try AI with permit; otherwise fallback to heuristics
      if (!quizData) {
        const permitted = await aiPermit();
        if (permitted) {
          try {
            quizData = await generateQuizWithAI(text);
            source = 'ai';
            // Cache the result if we have a postId
            if (quizData && postId && postId !== 'custom') {
              await redis.set(`pikaluku:quiz:${postId}`, JSON.stringify(quizData));
            }
          } catch (err) {
            console.error('AI generation failed, falling back to heuristics:', err);
            source = 'heuristic';
            debugInfo = `AI failed: ${err instanceof Error ? err.message : String(err)}`;

            // If rate limited, set backoff
            const ms = parseRetryMillis(err);
            await aiBackoff(ms);
            // Fallback to regex/heuristics
            quizData = extractQuestionFromText(text);
          }
        } else {
          source = 'heuristic';
          debugInfo = 'AI rate limit (soft cap) exceeded';
          quizData = extractQuestionFromText(text);
        }
      }

      res.json({
        type: 'quiz',
        quizData: quizData!,
        source,
        debug: debugInfo,
      });
    } catch (error) {
      console.error('Error crafting quiz:', error);
      res.status(500).json({
        status: 'error',
        message: 'Failed to generate quiz',
      });
    }
  }
);

/**
 * Verify user's answer to a quiz question
 * Uses semantic matching to check correctness
 */
router.post<{}, VerifyAnswerResponse | { status: string; message: string }>(
  '/api/verify-answer',
  async (req, res): Promise<void> => {
    try {
      const { userAnswer, correctAnswer, question } = req.body as VerifyAnswerRequest;

      if (!userAnswer || !correctAnswer) {
        res.status(400).json({
          status: 'error',
          message: 'Both userAnswer and correctAnswer are required',
        });
        return;
      }

      // Verification with AI and Caching
      let isCorrect = false;
      let confidence = 0;

      // Create a cache key based on the question and correct answer
      // Using a simple hash of the valid question/answer pair
      const qContextHash = simpleHash(`${question}:${correctAnswer}`);
      const verificationCacheKey = `pikaluku:verify:${qContextHash}`;
      const normalizedUserAnswer = userAnswer.trim().toLowerCase();

      // 1. Check if we've already verified this specific answer
      try {
        const cachedResult = await redis.hGet(verificationCacheKey, normalizedUserAnswer);
        if (cachedResult !== undefined && cachedResult !== null) {
          try {
            const parsed = JSON.parse(cachedResult);
            isCorrect =
              parsed.c === true ||
              parsed.isCorrect === true ||
              parsed === true ||
              cachedResult === 'true';
            confidence =
              typeof parsed.conf === 'number'
                ? parsed.conf
                : (parsed.confidence ?? (isCorrect ? 1 : 0));
          } catch {
            isCorrect = cachedResult === 'true';
            confidence = isCorrect ? 1 : 0;
          }
          res.json({ type: 'verify', correct: isCorrect, confidence });
          return;
        }
      } catch (e) {
        console.warn('Verification cache lookup failed:', e);
      }

      // 2. Use AI for semantic verification (with permit/backoff), else fallback
      const permitted = await aiPermit();
      if (permitted) {
        try {
          const aiResult = await verifyAnswerWithAI(userAnswer, correctAnswer, question);
          isCorrect = aiResult.isCorrect;
          confidence = aiResult.confidence;
          // Cache this specific answer
          await redis.hSet(verificationCacheKey, {
            [normalizedUserAnswer]: JSON.stringify({ c: isCorrect, conf: confidence }),
          });
        } catch (err) {
          console.error('AI verification failed, falling back to heuristics:', err);
          const ms = parseRetryMillis(err);
          await aiBackoff(ms);
          const heuristic = isAnswerCorrect(userAnswer, correctAnswer);
          isCorrect = heuristic.isCorrect;
          confidence = heuristic.confidence;
        }
      } else {
        const heuristic = isAnswerCorrect(userAnswer, correctAnswer);
        isCorrect = heuristic.isCorrect;
        confidence = heuristic.confidence;
      }

      res.json({
        type: 'verify',
        correct: isCorrect,
        confidence,
      });
    } catch (error) {
      console.error('Error verifying answer:', error);
      res.status(500).json({
        status: 'error',
        message: 'Failed to verify answer',
      });
    }
  }
);

/**
 * Submit game score to leaderboard
 * Stores score in Redis sorted set for global rankings
 */
router.post<{}, SubmitScoreResponse | { status: string; message: string }>(
  '/api/submit-score',
  async (req, res): Promise<void> => {
    try {
      const username = await reddit.getCurrentUsername();
      const { wpm, accuracy, correct, postId } = req.body as SubmitScoreRequest;

      if (!username) {
        res.status(401).json({
          status: 'error',
          message: 'User not authenticated',
        });
        return;
      }

      if (!postId) {
        res.status(400).json({
          status: 'error',
          message: 'postId is required',
        });
        return;
      }

      if (postId !== 'custom') {
        const alreadyCompleted = await hasCompletedPost(username, postId);
        if (alreadyCompleted) {
          res.status(409).json({
            status: 'already-completed',
            message: 'You already completed this post. Choose a new one to keep earning XP.',
          });
          return;
        }
      }

      const accuracyClamped = Math.max(0, Math.min(1, accuracy));

      // Calculate score: XP based on WPM and comprehension confidence
      // Higher WPM = more XP, scaled by comprehension accuracy
      // Bonus multiplier if answer is marked correct
      const currentRunScore = Math.floor(wpm * accuracyClamped * (correct ? 2 : 1));

      // Store in Redis leaderboard (sorted set) - ACCUMULATE score
      const leaderboardKey = 'pikaluku:leaderboard';

      // Use atomic increment for score accumulation
      await redis.zIncrBy(leaderboardKey, username, currentRunScore);

      // Store detailed stats in hash with atomic increment for games count
      const userStatsKey = `pikaluku:stats:${username}`;
      // Note: totalGames is just stored for reference, we can blindly increment
      await redis.hIncrBy(userStatsKey, 'totalGames', 1);

      await redis.hSet(userStatsKey, {
        lastWpm: wpm.toString(),
        lastAccuracy: accuracyClamped.toString(),
        lastRunScore: currentRunScore.toString(),
        timestamp: Date.now().toString(),
      });

      // Mark as completed only after successful score submission and answer verification
      if (postId !== 'custom' && correct) {
        await markPostCompleted(username, postId);
      }

      // Get user's rank
      // Since zRevRank is currently not supported in Devvit Redis, we calculate it using zCard and zRank
      // zRank returns 0-based index from low-to-high score.
      // Rank #1 (highest score) corresponds to the last index.
      const card = await redis.zCard(leaderboardKey);
      const zRank = await redis.zRank(leaderboardKey, username);
      // zRank is 0-based.
      // If we have 1 item, zRank is 0. Rank should be 1. (1-0 = 1)
      // If we have 3 items, highest score zRank is 2. Rank should be 1. (3-2 = 1)
      // If we have 3 items, lowest score zRank is 0. Rank should be 3. (3-0 = 3)
      const userRank = card - (zRank ?? 0);

      const stats: GameStats = {
        wpm,
        accuracy: accuracyClamped,
        correct,
        xpEarned: currentRunScore,
      };

      res.json({
        type: 'score-submit',
        success: true,
        stats,
        rank: userRank,
      });
    } catch (error) {
      console.error('Error submitting score:', error);
      res.status(500).json({
        status: 'error',
        message: 'Failed to submit score',
      });
    }
  }
);

/**
 * Get global leaderboard
 * Returns top 100 players ranked by score
 */
router.get<{}, GetLeaderboardResponse | { status: string; message: string }>(
  '/api/leaderboard',
  async (_req, res): Promise<void> => {
    try {
      const username = await reddit.getCurrentUsername();
      const leaderboardKey = 'pikaluku:leaderboard';

      // Get top 100 scores
      const topScores = await redis.zRange(leaderboardKey, 0, 99, { by: 'rank', reverse: true });

      const entries: LeaderboardEntry[] = await Promise.all(
        topScores.map(async (entry) => {
          const userStatsKey = `pikaluku:stats:${entry.member}`;
          const stats = await redis.hGetAll(userStatsKey);

          return {
            username: entry.member,
            score: entry.score,
            wpm: parseInt(stats.lastWpm || '0'),
            timestamp: parseInt(stats.timestamp || '0'),
          };
        })
      );

      // Get current user's rank if authenticated (use 0 for not found)
      let userRank = 0;
      if (username) {
        const rank = await redis.zRank(leaderboardKey, username);
        userRank = rank !== undefined ? rank + 1 : 0;
      }

      res.json({
        type: 'leaderboard',
        entries,
        userRank,
      });
    } catch (error) {
      console.error('Error fetching leaderboard:', error);
      res.status(500).json({
        status: 'error',
        message: 'Failed to fetch leaderboard',
      });
    }
  }
);

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Generate a simple hash of a string for caching keys
 */
function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16);
}

/**
 * Generate a quiz using Gemini AI
 */
async function generateQuizWithAI(text: string): Promise<QuizData> {
  // Truncate text to avoid token limits if necessary
  const safeText = text.substring(0, 3000);

  const prompt = `
    Analyze the following text and generate one specific comprehension question.
    Provide the correct answer in a factual, concise manner.
    
    Text: "${safeText}"
  `;

  const responseSchema: Schema = {
    type: Type.OBJECT,
    properties: {
      question: { type: Type.STRING },
      correctAnswer: { type: Type.STRING },
    },
    required: ['question', 'correctAnswer'],
  };

  try {
    const ai = await getAIClient();
    const response = await withTimeout(
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: responseSchema,
          temperature: 0.3,
        },
      }),
      5000,
      'Gemini generation timed out'
    );

    const jsonText = response.text || '{}';
    return JSON.parse(jsonText) as QuizData;
  } catch (err) {
    if (err instanceof Error && err.message === 'Gemini generation timed out') {
      console.warn('AI Generation timed out, falling back...');
    } else {
      console.error('AI Quiz Generation Error:', err);
    }
    throw err;
  }
}

/**
 * Verify Answer execution using Gemini AI
 */
async function verifyAnswerWithAI(
  userAnswer: string,
  correctAnswer: string,
  question: string
): Promise<{ isCorrect: boolean; confidence: number }> {
  const prompt = `
    Grade the user's answer based on semantic similarity to the correct answer.

    Context Question: "${question}"
    Correct Answer: "${correctAnswer}"
    User Answer: "${userAnswer}"

    Return TWO values:
    1. isCorrect (boolean): TRUE if answers match in meaning, FALSE otherwise
       - Accept synonyms, paraphrases, tense/number changes (detain ≈ arrest)
       - Ignore spelling and minor phrasing differences
       - Reject if different facts, contradictory, or missing key information
    
    2. confidence (0-1): Semantic similarity score regardless of correctness
       - 1.0 = Perfect match or clear synonym (e.g., "arrest" for "detain")
       - 0.7-0.9 = Close but imperfect (e.g., partial answer, minor detail off)
       - 0.4-0.6 = Vaguely related (e.g., same topic, wrong specifics)
       - 0.0-0.3 = Unrelated or completely wrong (e.g., "a guy" for "Siad Barre")

    Examples:
    - Correct: "Siad Barre" | User: "Siad Barre" → {isCorrect: true, confidence: 1.0}
    - Correct: "detaining protesters" | User: "arresting them" → {isCorrect: true, confidence: 0.95}
    - Correct: "Siad Barre" | User: "a political leader" → {isCorrect: false, confidence: 0.4}
    - Correct: "Siad Barre" | User: "a guy" → {isCorrect: false, confidence: 0.1}
    - Correct: "tear gas" | User: "rubber bullets" → {isCorrect: false, confidence: 0.2}

    Return JSON: {isCorrect: boolean, confidence: number}
  `;

  const responseSchema: Schema = {
    type: Type.OBJECT,
    properties: {
      isCorrect: { type: Type.BOOLEAN },
      confidence: { type: Type.NUMBER },
    },
    required: ['isCorrect', 'confidence'],
  };

  try {
    const ai = await getAIClient();
    const response = await withTimeout(
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: responseSchema,
          temperature: 0.1,
        },
      }),
      5000,
      'Gemini verification timed out'
    );

    const jsonText = response.text || '{}';
    const result = JSON.parse(jsonText);
    const isCorrect = result.isCorrect === true;
    const confidence =
      typeof result.confidence === 'number'
        ? Math.max(0, Math.min(1, result.confidence))
        : isCorrect
          ? 1
          : 0;
    return { isCorrect, confidence };
  } catch (err) {
    console.error('AI Verification Error:', err);
    throw err;
  }
}

/**
 * Extract a question from TIL text
 * Basic implementation - in production, use LLM
 */
function extractQuestionFromText(text: string): { question: string; correctAnswer: string } {
  // Our expanded content starts with "Today's interesting fact:"
  // Extract the actual fact (first sentence after the prefix)
  const factMatch = text.match(/Today's interesting fact:\s*([^.!?]+[.!?])/i);

  if (factMatch && factMatch[1]) {
    const fact = factMatch[1].trim().replace(/\.$/, ''); // Remove trailing period

    // Create different question types based on fact content
    let question = 'What interesting fact did you learn?';
    let answer = fact;

    // Try to make more specific questions based on content patterns
    if (fact.match(/\b(\d+)\b/)) {
      // Has numbers - ask about quantity/measurement
      question = 'What specific detail or number was mentioned in the text?';
    } else if (fact.match(/\b(invented|discovered|created|founded|built)\b/i)) {
      question = 'What was invented, discovered, or created?';
    } else if (fact.match(/\b(first|oldest|largest|smallest|tallest|fastest)\b/i)) {
      question = 'What record or superlative was mentioned?';
    } else if (fact.match(/\b(because|due to|reason|caused|led to)\b/i)) {
      question = 'What cause or reason was explained?';
    }

    return {
      question,
      correctAnswer: answer,
    };
  }

  // Fallback: try original TIL pattern (for custom text)
  const tilMatch = text.match(/TIL (?:that |about )?(.*?)(?:\.|,|;|\n)/i);
  if (tilMatch && tilMatch[1]) {
    const fact = tilMatch[1].trim();
    return {
      question: 'What did you learn from this text?',
      correctAnswer: fact,
    };
  }

  // Last resort: ask about main subject/topic
  // Extract the subject from the first meaningful sentence
  const sentences = text.split(/[.!?]/).filter((s) => s.trim().length > 10);
  const firstMeaningSentence = sentences[0] || text.substring(0, 100);

  // Try to extract the main subject (very basic - just get key nouns)
  const mainSubject = extractMainSubject(firstMeaningSentence);

  return {
    question: 'What was this text mainly about?',
    correctAnswer: mainSubject,
  };
}

/**
 * Extract main subject from a sentence (very basic NLP)
 */
function extractMainSubject(sentence: string): string {
  // Remove common prefixes
  let cleaned = sentence
    .replace(/^(Today's interesting fact:|Did you know\??|This is about|The text discusses?)/i, '')
    .trim();

  // If sentence has a verb, try to get subject before it
  const verbMatch = cleaned.match(
    /^([^,]+?)\s+(is|are|was|were|has|have|had|can|could|will|would|did|does)\s/i
  );
  if (verbMatch && verbMatch[1]) {
    return verbMatch[1].trim();
  }

  // Otherwise, take first clause or up to 50 chars
  const firstClause = cleaned.split(/[,;]/)[0];
  if (!firstClause) {
    return cleaned.substring(0, 50).trim();
  }
  return firstClause.length > 50 ? firstClause.substring(0, 50).trim() : firstClause.trim();
}

/**
 * Expand a generic title into readable content with context
 */
function expandTitleContent(title: string): string {
  // Add some filler to make short titles longer for reading
  const expanded = `${title}. `;
  return expanded.length < 300
    ? expanded + ` This story highlights important information worth considering. `
    : expanded;
}

/**
 * Expand a TIL title into readable content for RSVP reading
 * TIL posts are link posts, so the title contains the fact
 */
function expandTILContent(title: string): string {
  // Remove "TIL" or "TIL that" from the beginning
  let fact = title.replace(/^TIL\s+(that\s+)?/i, '').trim();

  // Capitalize first letter if needed
  if (fact.length > 0) {
    fact = fact.charAt(0).toUpperCase() + fact.slice(1);
  }

  // Add period if missing
  if (!/[.!?]$/.test(fact)) {
    fact += '.';
  }

  // Keep the content concise to avoid repetitive filler
  return `${fact}`;
}

/**
 * Try to extract text body from a Post with multiple field names
 * without additional network calls.
 */
function extractPostBodySync(post: any): string {
  // Check 'body' field first (often used in Devvit Post object)
  if (post?.body && typeof post.body === 'string' && post.body.length > 0) {
    return post.body;
  }

  // Common self-text fields
  const selftext = post?.selftext ?? post?.selfText ?? '';
  if (selftext && selftext.length > 0) {
    return selftext;
  }

  // Fallback text (used for legacy/old.reddit render)
  const fallback = post?.textFallback?.text ?? post?.text_fallback?.text ?? '';
  if (fallback && fallback.length > 0) {
    return fallback;
  }

  // Check direct text field (some APIs return it here)
  const directText = post?.text ?? '';
  if (directText && directText.length > 0) {
    return directText;
  }

  // RTJSON-richtext shapes
  const rtjson = post?.rtjson ?? post?.richtext ?? post?.richText ?? null;
  if (rtjson) {
    const text = flattenRtjsonToText(rtjson);
    if (text && text.length > 0) return text;
  }

  return '';
}

/**
 * Minimal RTJSON flattener: best-effort conversion to plain text
 */
function flattenRtjsonToText(rt: any): string {
  try {
    const doc = rt?.document ?? rt;
    const parts: string[] = [];
    const walk = (node: any) => {
      if (!node) return;
      if (typeof node === 'string') {
        parts.push(node);
        return;
      }
      if (Array.isArray(node)) {
        for (const n of node) walk(n);
        return;
      }
      if (node?.t) parts.push(String(node.t));
      if (node?.text) parts.push(String(node.text));
      if (node?.c) parts.push(String(node.c));
      if (node?.children) walk(node.children);
      if (node?.content) walk(node.content);
      if (node?.document) walk(node.document);
    };
    walk(doc);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

/**
 * Check if user answer is semantically correct
 * Basic string matching - in production, use LLM
 */
function isAnswerCorrect(
  userAnswer: string,
  correctAnswer: string
): { isCorrect: boolean; confidence: number } {
  const normalize = (str: string) =>
    str
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const userNorm = normalize(userAnswer);
  const correctNorm = normalize(correctAnswer);

  // If answer is very short, be lenient
  if (userAnswer.trim().length < 3) return { isCorrect: false, confidence: 0 };

  // Check for exact match
  if (userNorm === correctNorm) return { isCorrect: true, confidence: 1 };

  // Check if user answer contains most of the correct answer
  if (userNorm.includes(correctNorm) || correctNorm.includes(userNorm))
    return { isCorrect: true, confidence: 0.9 };

  // Extract meaningful words (filter out common words)
  const stopWords = new Set([
    'the',
    'a',
    'an',
    'and',
    'or',
    'but',
    'in',
    'on',
    'at',
    'to',
    'for',
    'of',
    'with',
    'by',
    'from',
    'up',
    'about',
    'into',
    'through',
    'during',
    'is',
    'are',
    'was',
    'were',
    'be',
    'been',
    'being',
    'have',
    'has',
    'had',
    'do',
    'does',
    'did',
    'will',
    'would',
    'could',
    'should',
    'may',
    'might',
    'can',
    'this',
    'that',
    'these',
    'those',
  ]);

  const getKeyWords = (text: string) =>
    text.split(/\s+/).filter((word) => word.length > 2 && !stopWords.has(word));

  const correctKeyWords = getKeyWords(correctNorm);
  const userKeyWords = getKeyWords(userNorm);

  if (correctKeyWords.length === 0) return { isCorrect: true, confidence: 0.5 }; // If no key words, accept any answer

  // Count matching key words (with partial matching)
  let matches = 0;
  for (const correctWord of correctKeyWords) {
    for (const userWord of userKeyWords) {
      // Exact match or one contains the other
      if (
        userWord === correctWord ||
        userWord.includes(correctWord) ||
        correctWord.includes(userWord)
      ) {
        matches++;
        break;
      }
    }
  }

  // Very lenient threshold - if user got any key concepts, accept it
  // This is 25% threshold which is very forgiving
  const matchRatio = matches / correctKeyWords.length;
  const isCorrect = matchRatio > 0.25;
  const confidence = Math.max(0, Math.min(1, matchRatio));
  return { isCorrect, confidence };
}

// ============================================
// EXISTING ROUTES
// ============================================

router.get<{ postId: string }, InitResponse | { status: string; message: string }>(
  '/api/init',
  async (_req, res): Promise<void> => {
    const { postId } = context;

    if (!postId) {
      console.error('API Init Error: postId not found in devvit context');
      res.status(400).json({
        status: 'error',
        message: 'postId is required but missing from context',
      });
      return;
    }

    try {
      const [count, username] = await Promise.all([
        redis.get('count'),
        reddit.getCurrentUsername(),
      ]);

      res.json({
        type: 'init',
        postId: postId,
        count: count ? parseInt(count) : 0,
        username: username ?? 'anonymous',
      });
    } catch (error) {
      console.error(`API Init Error for post ${postId}:`, error);
      let errorMessage = 'Unknown error during initialization';
      if (error instanceof Error) {
        errorMessage = `Initialization failed: ${error.message}`;
      }
      res.status(400).json({ status: 'error', message: errorMessage });
    }
  }
);

router.post<{ postId: string }, IncrementResponse | { status: string; message: string }, unknown>(
  '/api/increment',
  async (_req, res): Promise<void> => {
    const { postId } = context;
    if (!postId) {
      res.status(400).json({
        status: 'error',
        message: 'postId is required',
      });
      return;
    }

    res.json({
      count: await redis.incrBy('count', 1),
      postId,
      type: 'increment',
    });
  }
);

router.post<{ postId: string }, DecrementResponse | { status: string; message: string }, unknown>(
  '/api/decrement',
  async (_req, res): Promise<void> => {
    const { postId } = context;
    if (!postId) {
      res.status(400).json({
        status: 'error',
        message: 'postId is required',
      });
      return;
    }

    res.json({
      count: await redis.incrBy('count', -1),
      postId,
      type: 'decrement',
    });
  }
);

router.post('/internal/on-app-install', async (_req, res): Promise<void> => {
  try {
    const post = await createPost();

    res.json({
      status: 'success',
      message: `Post created in subreddit ${context.subredditName} with id ${post.id}`,
    });
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    res.status(400).json({
      status: 'error',
      message: 'Failed to create post',
    });
  }
});

router.post('/internal/menu/post-create', async (_req, res): Promise<void> => {
  try {
    const post = await createPost();

    res.json({
      navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
    });
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    res.status(400).json({
      status: 'error',
      message: 'Failed to create post',
    });
  }
});

// Use router middleware
app.use(router);

// Get port from environment variable with fallback
const port = getServerPort();

const server = createServer(app);
server.on('error', (err) => console.error(`server error; ${err.stack}`));
server.listen(port);
