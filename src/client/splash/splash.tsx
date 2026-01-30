import '../index.css';

import { navigateTo } from '@devvit/web/client';
import { context, requestExpandedMode } from '@devvit/web/client';
import { Zap, Zap as ZapIcon } from 'lucide-react';
import { StrictMode, useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { RSVPReader } from '../components/RSVPReader';

export const Splash = () => {
  const demoText = "Test your reading speed and comprehension. Race against the clock. Read faster. Score higher.";
  const words = demoText.split(/[\s-]+/).filter(w => w.length > 0);

  // Demo state
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [countdown, setCountdown] = useState(0);

  return (
    <div className="relative min-h-screen bg-black text-white overflow-hidden">
      {/* Compact Logo & Title - Top Left */}
      <div className="absolute top-4 left-4 flex items-center gap-2 z-10">
        <div className="bg-yellow-500 p-1.5 rounded-md">
          <Zap className="text-black fill-black" size={16} />
        </div>
        <h1 className="text-xl font-black tracking-tighter italic text-yellow-500">
          PIKALUKU
        </h1>
      </div>

      {/* Center RSVP Demo Area */}
      <div className="flex flex-col items-center justify-center min-h-screen px-4">
        {/* RSVP Reader Display */}
        <div className="relative w-full max-w-4xl">
          {/* Guide lines for RSVP */}
          <div className="absolute top-0 bottom-0 left-1/2 w-px bg-zinc-800 -translate-x-1/2 opacity-20"></div>
          <div className="absolute left-0 right-0 top-1/2 h-px bg-zinc-800 -translate-y-1/2 opacity-20"></div>

          {/* RSVP Word Display */}
          <div className="flex items-center justify-center h-32 sm:h-40 md:h-48">
            <RSVPWordDisplay
              words={words}
              currentIndex={currentIndex}
              setCurrentIndex={setCurrentIndex}
              isPlaying={isPlaying}
              setIsPlaying={setIsPlaying}
            />
          </div>
        </div>



        {/* CTA Button */}
        <button
          className="px-8 py-3 bg-yellow-500 text-black font-bold rounded-lg cursor-pointer transition-all duration-200 hover:bg-yellow-400 hover:scale-105 text-lg w-full max-w-xs"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
        >
          Enter the Arena
        </button>
        {/* Hint Text */}
        <p className="text-zinc-600 text-xs mt-4 uppercase tracking-widest">
          Tap words to pause
        </p>
        {/* Compact Stats Below RSVP */}
        <div className="grid grid-cols-3 gap-2 w-full max-w-md mt-8 mb-6">
          <div className="bg-zinc-900/50 p-2 rounded-lg text-center border border-zinc-800">
            <div className="text-yellow-500 text-sm">⚡</div>
            <p className="text-[10px] text-zinc-500 mt-0.5">Max Speed</p>
            <p className="text-xs font-bold">1200+ WPM</p>
          </div>
          <div className="bg-zinc-900/50 p-2 rounded-lg text-center border border-zinc-800">
            <div className="text-yellow-500 text-sm">🧠</div>
            <p className="text-[10px] text-zinc-500 mt-0.5">AI Quiz</p>
            <p className="text-xs font-bold">Smart Tests</p>
          </div>
          <div className="bg-zinc-900/50 p-2 rounded-lg text-center border border-zinc-800">
            <div className="text-yellow-500 text-sm">🏆</div>
            <p className="text-[10px] text-zinc-500 mt-0.5">Leaderboard</p>
            <p className="text-xs font-bold">Global Rank</p>
          </div>
        </div>

      </div>
    </div>
  );
};

// Mini RSVP Word Display Component
const RSVPWordDisplay = ({
  words,
  currentIndex,
  setCurrentIndex,
  isPlaying,
  setIsPlaying
}: {
  words: string[];
  currentIndex: number;
  setCurrentIndex: (index: number) => void;
  isPlaying: boolean;
  setIsPlaying: (playing: boolean) => void;
}) => {
  const intervalRef = useRef<number | null>(null);
  const wpm = 350;

  useEffect(() => {
    if (isPlaying && currentIndex < words.length) {
      const msPerWord = 60000 / wpm;

      intervalRef.current = window.setInterval(() => {
        setCurrentIndex((prev) => {
          if (prev >= words.length - 1) {
            // Loop back to start
            return 0;
          }
          return prev + 1;
        });
      }, msPerWord);
    }

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [isPlaying, currentIndex, words.length, setCurrentIndex]);

  // Auto-start after a brief delay
  useEffect(() => {
    const timer = setTimeout(() => setIsPlaying(true), 1000);
    return () => clearTimeout(timer);
  }, [setIsPlaying]);

  const getORPParts = (word: string) => {
    if (!word) return { left: '', center: '', right: '' };
    const length = word.length;
    const centerIndex = length === 1 ? 0 : Math.ceil(length / 2) - 1;

    return {
      left: word.slice(0, centerIndex),
      center: word[centerIndex],
      right: word.slice(centerIndex + 1),
    };
  };

  const currentWord = words[currentIndex] || '';
  const { left, center, right } = getORPParts(currentWord);

  return (
    <div
      className="flex items-center justify-center text-4xl sm:text-5xl md:text-6xl font-mono text-white tracking-wide cursor-pointer"
      onClick={() => setIsPlaying(!isPlaying)}
    >
      <div className="w-[42vw] flex justify-end text-zinc-400">
        {left}
      </div>
      <div className="text-yellow-500 font-bold mx-0.5">
        {center}
      </div>
      <div className="w-[42vw] flex justify-start text-zinc-400">
        {right}
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
