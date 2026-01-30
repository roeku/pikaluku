import React, { useState, useEffect } from 'react';
import { navigateTo } from '@devvit/web/client';
import { Zap, Play, Settings, BookOpen, AlertCircle, Trophy, Home, RotateCcw } from 'lucide-react';
import { RSVPReader } from '../components/RSVPReader';
import {
  RedditPost,
  QuizData,
  GameStats,
  LeaderboardEntry,
  GenerateQuizResponse,
  VerifyAnswerResponse,
  SubmitScoreResponse,
  GetLeaderboardResponse
} from '../../shared/types/api';

type Screen = 'menu' | 'loading' | 'reader' | 'quiz' | 'results' | 'leaderboard';

interface Subreddit {
  name: string;
  displayName: string;
  emoji: string;
}

export const App = () => {
  const [screen, setScreen] = useState<Screen>('menu');
  const [subreddits, setSubreddits] = useState<Subreddit[]>([]);
  const [selectedPost, setSelectedPost] = useState<RedditPost | null>(null);
  const [customText, setCustomText] = useState('');
  const [wpm, setWpm] = useState<number>(400);
  const [loadingMsg, setLoadingMsg] = useState('');

  // Quiz State
  const [quizData, setQuizData] = useState<QuizData | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [gameStats, setGameStats] = useState<GameStats | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [quizFeedback, setQuizFeedback] = useState<{
    question: string;
    userAnswer: string;
    correctAnswer: string;
  } | null>(null);

  // Reader State
  const [words, setWords] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [userAnswer, setUserAnswer] = useState('');

  // Fetch available subreddits on mount
  useEffect(() => {
    fetchSubreddits();
  }, []);

  const fetchSubreddits = async () => {
    try {
      const response = await fetch('/api/subreddits');
      if (!response.ok) {
        console.error('Error fetching subreddits:', response.status, response.statusText);
        setSubreddits([]);
        return;
      }
      const data = await response.json();
      setSubreddits(Array.isArray((data as any).subreddits) ? data.subreddits : []);
    } catch (error) {
      console.error('Error fetching subreddits:', error);
      setSubreddits([]);
    }
  };

  const fetchLeaderboard = async () => {
    try {
      const response = await fetch('/api/leaderboard');
      const data: GetLeaderboardResponse = await response.json();
      setLeaderboard(data.entries);
    } catch (error) {
      console.error('Error fetching leaderboard:', error);
    }
  };

  const handleSubredditSelect = async (subreddit: string) => {
    setScreen('loading');
    setLoadingMsg('Finding a post for you...');

    try {
      // Fetch random post from selected subreddit
      const postResponse = await fetch('/api/random-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subreddit }),
      });

      if (!postResponse.ok) {
        const errorData = await postResponse.json();
        setLoadingMsg(errorData.message || 'Failed to fetch post');
        setTimeout(() => setScreen('menu'), 2000);
        return;
      }

      const post: RedditPost = await postResponse.json();
      setSelectedPost(post);

      setLoadingMsg('Preparing your challenge...');

      // Generate quiz
      setLoadingMsg('Crafting quiz question...');
      const quizResponse = await fetch('/api/generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: post.content, postId: post.id }),
      });

      if (quizResponse.status === 409) {
        const errorData = await quizResponse.json();
        setLoadingMsg(errorData.message || 'Post already completed. Try another!');
        setTimeout(() => setScreen('menu'), 1500);
        return;
      }

      if (!quizResponse.ok) {
        throw new Error('Failed to start quiz');
      }
      const data: GenerateQuizResponse = await quizResponse.json();
      setQuizData(data.quizData);

      // Prepare words for RSVP - split on spaces and hyphens to handle hyphenated words
      const splitWords = post.content.trim().split(/[\s-]+/).filter(word => word.length > 0);
      setWords(splitWords);
      setCurrentIndex(0);
      setCountdown(3);
      setIsPlaying(false);

      setScreen('reader');
    } catch (error) {
      console.error(error);
      setLoadingMsg('Error initializing AI. Try again.');
      setTimeout(() => setScreen('menu'), 2000);
    }
  };

  const handleStart = async (post: RedditPost) => {
    setSelectedPost(post);
    setScreen('loading');
    setLoadingMsg('Preparing your challenge...');

    try {
      setLoadingMsg('Crafting quiz question...');
      const response = await fetch('/api/generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: post.content, postId: post.id }),
      });

      if (response.status === 409) {
        const errorData = await response.json();
        setLoadingMsg(errorData.message || 'Post already completed. Pick another!');
        setTimeout(() => setScreen('menu'), 1500);
        return;
      }

      if (!response.ok) {
        throw new Error('Failed to start quiz');
      }
      const data: GenerateQuizResponse = await response.json();
      setQuizData(data.quizData);

      // Prepare words for RSVP - split on spaces and hyphens to handle hyphenated words
      const splitWords = post.content.trim().split(/[\s-]+/).filter(word => word.length > 0);
      setWords(splitWords);
      setCurrentIndex(0);
      setCountdown(3);
      setIsPlaying(false);

      setScreen('reader');
    } catch (error) {
      console.error(error);
      setLoadingMsg('Error initializing AI. Try again.');
      setTimeout(() => setScreen('menu'), 2000);
    }
  };

  const handleCustomStart = async () => {
    if (customText.length < 50) return;

    const customPost: RedditPost = {
      id: 'custom',
      title: 'Custom Text',
      content: customText,
      subreddit: 'custom',
      author: 'you',
      url: '',
    };

    await handleStart(customPost);
  };

  const handleReadingComplete = () => {
    setIsPlaying(false);
    setScreen('quiz');
  };

  const handleQuizSubmit = async () => {
    if (!quizData || !selectedPost) return;
    setIsVerifying(true);

    try {
      // Store quiz feedback for results screen
      setQuizFeedback({
        question: quizData.question,
        userAnswer: userAnswer,
        correctAnswer: quizData.correctAnswer,
      });

      const verifyResponse = await fetch('/api/verify-answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userAnswer,
          correctAnswer: quizData.correctAnswer,
          question: quizData.question,
        }),
      });
      const verifyData: VerifyAnswerResponse = await verifyResponse.json();

      const confidence = Math.max(0, Math.min(1, verifyData.confidence ?? (verifyData.correct ? 1 : 0)));

      const scoreResponse = await fetch('/api/submit-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wpm,
          accuracy: confidence,
          correct: verifyData.correct,
          postId: selectedPost.id,
        }),
      });

      if (scoreResponse.status === 409) {
        const errorData = await scoreResponse.json();
        alert(errorData.message || 'You already completed this post. Pick a new one!');
        setIsVerifying(false);
        setScreen('menu');
        return;
      }

      if (!scoreResponse.ok) {
        throw new Error('Failed to submit score');
      }

      const scoreData: SubmitScoreResponse = await scoreResponse.json();

      setGameStats(scoreData.stats);
      setIsVerifying(false);
      setScreen('results');
    } catch (error) {
      console.error('Error submitting quiz:', error);
      setIsVerifying(false);
    }
  };

  // Render different screens
  return (
    <div className="min-h-screen bg-black text-zinc-100 font-sans selection:bg-yellow-500/30">
      {screen === 'menu' && (
        <MenuScreen
          wpm={wpm}
          setWpm={setWpm}
          subreddits={subreddits}
          customText={customText}
          setCustomText={setCustomText}
          onSubredditSelect={handleSubredditSelect}
          onCustomStart={handleCustomStart}
          onShowLeaderboard={() => {
            fetchLeaderboard();
            setScreen('leaderboard');
          }}
        />
      )}

      {screen === 'loading' && (
        <LoadingScreen message={loadingMsg} />
      )}

      {screen === 'reader' && (
        <RSVPReader
          words={words}
          wpm={wpm}
          currentIndex={currentIndex}
          setCurrentIndex={setCurrentIndex}
          isPlaying={isPlaying}
          setIsPlaying={setIsPlaying}
          countdown={countdown}
          setCountdown={setCountdown}
          onComplete={handleReadingComplete}
          onExit={() => setScreen('menu')}
        />
      )}

      {screen === 'quiz' && quizData && (
        <QuizScreen
          quizData={quizData}
          userAnswer={userAnswer}
          setUserAnswer={setUserAnswer}
          isVerifying={isVerifying}
          onSubmit={handleQuizSubmit}
        />
      )}

      {screen === 'results' && gameStats && (
        <ResultsScreen
          stats={gameStats}
          selectedPost={selectedPost}
          quizFeedback={quizFeedback}
          onRestart={() => {
            if (selectedPost) handleStart(selectedPost);
          }}
          onHome={() => setScreen('menu')}
          canRestart={selectedPost?.id === 'custom'}
        />
      )}

      {screen === 'leaderboard' && (
        <LeaderboardScreen
          entries={leaderboard}
          onBack={() => setScreen('menu')}
        />
      )}
    </div>
  );
};

// ============================================
// MENU SCREEN COMPONENT
// ============================================

interface MenuScreenProps {
  wpm: number;
  setWpm: (wpm: number) => void;
  subreddits: Subreddit[];
  customText: string;
  setCustomText: (text: string) => void;
  onSubredditSelect: (subreddit: string) => void;
  onCustomStart: () => void;
  onShowLeaderboard: () => void;
}

const MenuScreen: React.FC<MenuScreenProps> = ({
  wpm,
  setWpm,
  subreddits,
  customText,
  setCustomText,
  onSubredditSelect,
  onCustomStart,
  onShowLeaderboard,
}) => {
  return (
    <div className="max-w-6xl mx-auto px-6 py-8">
      {/* Header */}
      <header className="mb-8 flex flex-col md:flex-row justify-between items-start md:items-end gap-6">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="bg-yellow-500 p-2 rounded-lg">
              <Zap className="text-black fill-black" size={24} />
            </div>
            <h1 className="text-5xl font-black tracking-tighter italic text-white">
              PIKALUKU
            </h1>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            onClick={onShowLeaderboard}
            className="flex items-center gap-2 px-4 py-2 bg-zinc-900 rounded-full border border-zinc-800 hover:border-yellow-500/50 transition-colors"
          >
            <Trophy size={16} className="text-yellow-500" />
            <span className="text-sm">Leaderboard</span>
          </button>
          {/* <div className="flex items-center gap-2 px-4 py-2 bg-zinc-900 rounded-full border border-zinc-800">
            <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span>
            <span className="text-xs font-mono text-zinc-400">ONLINE</span>
          </div> */}
        </div>
      </header>

      <main className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col: Setup */}
        <div className="lg:col-span-8 space-y-6">
          {/* WPM Selector */}
          <div className="bg-zinc-900/50 border border-zinc-800 p-6 rounded-2xl">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Settings size={18} /> Speed
              </h2>
              <span className="text-3xl font-mono font-bold text-yellow-500">
                {wpm} <span className="text-sm text-zinc-500">WPM</span>
              </span>
            </div>
            <input
              type="range"
              min="200"
              max="1200"
              step="50"
              value={wpm}
              onChange={(e) => setWpm(Number(e.target.value))}
              className="w-full h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-yellow-500"
            />
            {/* <div className="flex justify-between text-xs text-zinc-600 mt-2 font-mono">
              <span>Bronze</span>
              <span>Silver</span>
              <span>Gold</span>
              <span>Diamond</span>
            </div> */}
          </div>

          {/* Subreddit Selection */}
          <div className="space-y-4">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <BookOpen size={18} /> Choose Your Challenge
            </h2>
            <p className="text-sm text-zinc-500">
              Pick a subreddit and we'll assign you a random post to speed read!
            </p>

            {subreddits.length === 0 ? (
              <div className="text-center py-8 text-zinc-500">
                Loading subreddits...
              </div>
            ) : (
              <div className="grid gap-3">
                {subreddits.map((subreddit) => (
                  <button
                    key={subreddit.name}
                    onClick={() => onSubredditSelect(subreddit.name)}
                    className="group relative p-6 bg-zinc-900 border border-zinc-800 rounded-xl text-left transition-all hover:border-yellow-500/50 hover:bg-zinc-800"
                  >
                    <div className="flex items-center gap-4">
                      <div className="text-4xl">{subreddit.emoji}</div>
                      <div className="flex-1">
                        <h3 className="font-bold text-lg text-zinc-200 group-hover:text-white mb-1">
                          {subreddit.displayName}
                        </h3>
                        <p className="text-xs text-zinc-500">
                          r/{subreddit.name}
                        </p>
                      </div>
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity">
                        <Play size={24} className="text-yellow-500 fill-yellow-500" />
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Custom Input */}
            {/* <div className="relative mt-6">
              <h3 className="text-sm font-bold text-zinc-400 mb-2">Or Bring Your Own Text</h3>
              <textarea
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Paste any text here to practice (articles, stories, etc)..."
                className="w-full bg-zinc-900/50 border border-zinc-800 rounded-2xl p-4 text-zinc-300 focus:outline-none focus:border-yellow-500/50 resize-none h-24 text-sm"
              />
              {customText.length > 50 && (
                <button
                  onClick={onCustomStart}
                  className="absolute bottom-3 right-3 bg-yellow-500 hover:bg-yellow-400 text-black font-bold px-3 py-1.5 rounded-lg flex items-center gap-2 text-sm transition-colors"
                >
                  <Play size={14} fill="currentColor" /> Start
                </button>
              )}
            </div> */}
          </div>
        </div>

        {/* Right Col: Info */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-gradient-to-br from-blue-900/20 to-purple-900/20 border border-blue-500/20 rounded-2xl p-6">
            <div className="flex items-start gap-3">
              <AlertCircle className="text-blue-400 shrink-0 mt-1" size={20} />
              <div>
                <h4 className="font-bold text-blue-400 mb-2">How it works</h4>
                <p className="text-sm text-zinc-400 leading-relaxed">
                  Focus on the <span className="text-yellow-500 font-bold">Yellow Letter</span> in the center.
                  Don't move your eyes. Let the words flow through your brain at blazing speed.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

// ============================================
// LOADING SCREEN COMPONENT
// ============================================

interface LoadingScreenProps {
  message: string;
}

const LoadingScreen: React.FC<LoadingScreenProps> = ({ message }) => {
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-black z-50">
      <div className="w-16 h-16 border-4 border-zinc-800 border-t-yellow-500 rounded-full animate-spin mb-6"></div>
      <h2 className="text-xl font-mono text-white animate-pulse text-center px-4">{message}</h2>
    </div>
  );
};

// RSVP Reader component now imported from ../components/RSVPReader.tsx

// ============================================
// QUIZ SCREEN COMPONENT
// ============================================

interface QuizScreenProps {
  quizData: QuizData;
  userAnswer: string;
  setUserAnswer: (answer: string) => void;
  isVerifying: boolean;
  onSubmit: () => void;
}

const QuizScreen: React.FC<QuizScreenProps> = ({
  quizData,
  userAnswer,
  setUserAnswer,
  isVerifying,
  onSubmit,
}) => {
  return (
    <div className="max-w-2xl mx-auto px-6 py-12">
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-8">
        <h2 className="text-2xl font-bold mb-2">Quiz Question</h2>
        <p className="text-zinc-500 mb-8">Show what you learned from that blazing read.</p>

        <div className="mb-6">
          <label className="text-zinc-400 text-sm font-bold mb-3 block">
            {quizData.question}
          </label>
          <textarea
            value={userAnswer}
            onChange={(e) => setUserAnswer(e.target.value)}
            placeholder="Type your answer here..."
            className="w-full bg-zinc-800 border border-zinc-700 rounded-xl p-4 text-white focus:outline-none focus:border-yellow-500/50 resize-none h-32"
            disabled={isVerifying}
          />
        </div>

        <button
          onClick={onSubmit}
          disabled={isVerifying || !userAnswer.trim()}
          className="w-full bg-yellow-500 hover:bg-yellow-400 disabled:bg-zinc-800 disabled:text-zinc-600 text-black font-bold py-4 rounded-xl transition-colors"
        >
          {isVerifying ? 'Verifying...' : 'Submit Answer'}
        </button>
      </div>
    </div>
  );
};

// ============================================
// RESULTS SCREEN COMPONENT
// ============================================

interface ResultsScreenProps {
  stats: GameStats;
  selectedPost: RedditPost | null;
  quizFeedback: {
    question: string;
    userAnswer: string;
    correctAnswer: string;
  } | null;
  onRestart: () => void;
  onHome: () => void;
  canRestart: boolean;
}

const ResultsScreen: React.FC<ResultsScreenProps> = ({ stats, selectedPost, quizFeedback, onRestart, onHome, canRestart }) => {
  return (
    <div className="min-h-screen flex items-center justify-center bg-black">
      <div className="max-w-2xl mx-auto px-6 py-8">
        <div className="text-center mb-8">
          <div className="inline-block bg-yellow-500 p-4 rounded-full mb-4">
            {stats.correct ? (
              <Trophy size={48} className="text-black" />
            ) : (
              <AlertCircle size={48} className="text-black" />
            )}
          </div>
          <h1 className="text-xl font-black mb-2">
            {stats.correct ? 'Mission Complete!' : 'Not Quite!'}
          </h1>
          <p className="text-zinc-500">
            {stats.correct ? 'You nailed it!' : 'Keep practicing!'}
          </p>
        </div>
        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 mb-6">
          <div className="grid grid-cols-3 gap-2">
            <div className="text-center">
              <div className="text-zinc-500 text-sm mb-2">Speed <span className='text-sm'>/ WPM</span></div>
              <div className="text-3xl font-bold text-yellow-500">{stats.wpm}</div>
            </div>
            <div className="text-center">
              <div className="text-zinc-500 text-sm mb-2">Grasp</div>
              <div className="text-3xl font-bold">{Math.round(stats.accuracy * 100)}%</div>
            </div>
            <div className="text-center">
              <div className="text-zinc-500 text-sm mb-2">XP Earned</div>
              <div className="text-3xl font-bold text-green-500">{stats.xpEarned}</div>
            </div>
          </div>
        </div>
        {/* Quiz Feedback Section */}
        {quizFeedback && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 mb-6">
            <h3 className="font-bold text-zinc-300 mb-4">Quiz Feedback</h3>
            <div className="space-y-4">
              <div>
                <div className="text-sm text-zinc-500 mb-1">Question:</div>
                <div className="text-zinc-200">{quizFeedback.question}</div>
              </div>
              <div>
                <div className="text-sm text-zinc-500 mb-1">Your Answer:</div>
                <div className={`${stats.correct ? 'text-green-400' : 'text-red-400'}`}>
                  {quizFeedback.userAnswer}
                </div>
              </div>
              {!stats.correct && (
                <div>
                  <div className="text-sm text-zinc-500 mb-1">Correct Answer:</div>
                  <div className="text-green-400">{quizFeedback.correctAnswer}</div>
                </div>
              )}
            </div>
          </div>
        )}



        <div className="flex gap-4">
          <button
            onClick={() => {
              if (canRestart) {
                onRestart();
              } else if (selectedPost?.url) {
                navigateTo(selectedPost.url);
              }
            }}
            disabled={canRestart ? false : !selectedPost?.url}
            className={`flex-1 font-bold py-4 rounded-xl flex items-center justify-center gap-2 ${canRestart
              ? 'bg-yellow-500 hover:bg-yellow-400 text-black'
              : selectedPost?.url
                ? 'bg-yellow-500 hover:bg-yellow-400 text-black'
                : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
              }`}
          >
            <RotateCcw size={20} /> {canRestart ? 'Try Again' : 'View Post'}
          </button>
          <button
            onClick={onHome}
            className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-white font-bold py-4 rounded-xl flex items-center justify-center gap-2"
          >
            <Home size={20} /> Home
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================
// LEADERBOARD SCREEN COMPONENT
// ============================================

interface LeaderboardScreenProps {
  entries: LeaderboardEntry[];
  onBack: () => void;
}

const LeaderboardScreen: React.FC<LeaderboardScreenProps> = ({ entries, onBack }) => {
  return (
    <div className="max-w-4xl mx-auto px-6 py-12">
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-4xl font-black">Leaderboard</h1>
        <button
          onClick={onBack}
          className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg"
        >
          Back
        </button>
      </div>

      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6">
        <div className="space-y-4">
          {entries.length === 0 ? (
            <div className="text-center py-12 text-zinc-500">
              No entries yet. Be the first!
            </div>
          ) : (
            entries.map((entry, index) => (
              <div
                key={index}
                className="flex justify-between items-center border-b border-zinc-800 last:border-0"
              >
                <div className="flex items-center gap-4">
                  <span className={`font-mono text-2xl ${index < 3 ? 'text-yellow-500' : 'text-zinc-600'}`}>
                    #{index + 1}
                  </span>
                  <div className="font-bold">{entry.username}</div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-bold text-yellow-500">{entry.wpm} WPM</div>
                  <div className="text-xs text-zinc-500">{entry.score} pts</div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

