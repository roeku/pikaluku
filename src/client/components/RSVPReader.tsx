import { useEffect, useRef, useState } from 'react';
import { FastForward, Pause, Play, RotateCcw } from 'lucide-react';

export interface RSVPReaderProps {
  words: string[];
  wpm: number;
  currentIndex: number;
  setCurrentIndex: (index: number) => void;
  isPlaying: boolean;
  setIsPlaying: (playing: boolean) => void;
  countdown: number;
  setCountdown: (count: number) => void;
  onComplete: () => void;
  onExit?: () => void;
  showControls?: boolean;
  autoStart?: boolean;
}

export const RSVPReader: React.FC<RSVPReaderProps> = ({
  words,
  wpm,
  currentIndex,
  setCurrentIndex,
  isPlaying,
  setIsPlaying,
  countdown,
  setCountdown,
  onComplete,
  onExit,
  showControls = true,
  autoStart = false,
}) => {
  // intervalRef removed in favor of setTimeout within useEffect
  const touchStartX = useRef<number | null>(null);

  // Countdown timer
  useEffect(() => {
    if (countdown > 0 && !autoStart) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => clearTimeout(timer);
    } else if (autoStart || countdown === 0) {
      setIsPlaying(true);
    }
  }, [countdown, setCountdown, autoStart, setIsPlaying]);

  // The Game Loop - with WPM ramping and Punctuation Pauses
  useEffect(() => {
    if (!isPlaying || (countdown > 0 && !autoStart) || currentIndex >= words.length) {
      return;
    }

    // Calculate dynamic WPM: start at 60% of target, ramp to 100% by end
    const progress = currentIndex / Math.max(1, words.length - 1);
    const minWpm = Math.max(100, wpm * 0.6); // Start at 60% but minimum 100 WPM
    const currentWpm = minWpm + (wpm - minWpm) * progress;
    let delay = 60000 / currentWpm;

    // Add pauses for punctuation
    const currentWord = words[currentIndex] || '';
    const lastChar = currentWord.trim().slice(-1);

    // Strong pauses for sentences
    if (['.', '!', '?', '"', '”'].includes(lastChar)) {
      delay *= 1.8;
    }
    // Moderate pauses for clauses
    else if ([',', ';', ':', '-', '—', ')', ']'].includes(lastChar)) {
      delay *= 1.4;
    }

    const timer = setTimeout(() => {
      setCurrentIndex(prev => {
        if (prev >= words.length - 1) {
          setIsPlaying(false);
          onComplete();
          return prev;
        }
        return prev + 1;
      });
    }, delay);

    return () => clearTimeout(timer);
  }, [isPlaying, countdown, wpm, words, currentIndex, onComplete, setCurrentIndex, setIsPlaying, autoStart]);

  // ORP Calculation Logic
  const getORPParts = (word: string) => {
    if (!word) return { left: '', center: '', right: '' };

    const length = word.length;
    let centerIndex = 0;

    // Logic: Center roughly at the visual middle of the word
    if (length === 1) centerIndex = 0;
    else centerIndex = Math.ceil(length / 2) - 1;

    if (centerIndex < 0) centerIndex = 0;
    if (centerIndex >= length) centerIndex = length - 1;

    return {
      left: word.slice(0, centerIndex),
      center: word[centerIndex],
      right: word.slice(centerIndex + 1),
    };
  };

  const currentWord = words[currentIndex] || '';
  const { left, center, right } = getORPParts(currentWord);

  // Gesture Handlers
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const touchEndX = e.changedTouches[0].clientX;
    const deltaX = touchEndX - touchStartX.current;

    if (Math.abs(deltaX) > 50) {
      if (deltaX > 0) {
        setCurrentIndex(prev => Math.min(prev + 10, words.length - 1));
      } else {
        setCurrentIndex(prev => Math.max(prev - 10, 0));
      }
    } else {
      setIsPlaying(prev => !prev);
    }
    touchStartX.current = null;
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsPlaying(prev => !prev);
  };

  const progress = words.length > 0 ? (currentIndex / words.length) * 100 : 0;

  if (countdown > 0 && !autoStart) {
    return (
      <div className="fixed inset-0 bg-black z-50 flex items-center justify-center flex-col">
        <div className="text-9xl font-black text-yellow-400 animate-pulse font-mono">
          {countdown}
        </div>
        <p className="text-zinc-500 mt-4 text-sm uppercase tracking-widest">Get Ready</p>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 bg-zinc-950 z-50 flex flex-col items-center justify-center touch-none select-none"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onMouseDown={handleMouseDown}
    >
      {/* Top Bar */}
      {showControls && onExit && (
        <div className="absolute top-0 w-full p-6 flex justify-between items-center z-10">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onExit();
            }}
            className="text-zinc-500 hover:text-white transition-colors uppercase text-xs tracking-widest font-bold"
          >
            Exit
          </button>
          <div className="flex gap-4 text-xs font-mono text-zinc-500">
            <span>{(() => {
              const progress = words.length > 0 ? currentIndex / Math.max(1, words.length - 1) : 0;
              const minWpm = Math.max(100, wpm * 0.6);
              const currentWpm = minWpm + (wpm - minWpm) * progress;
              return Math.round(currentWpm);
            })()} WPM</span>
            <span>
              {currentIndex + 1} / {words.length}
            </span>
          </div>
        </div>
      )}

      {/* RSVP Display Area */}
      <div className="w-full relative flex items-center justify-center h-48 sm:h-64">
        {/* Guides for visual alignment */}
        <div className="absolute top-0 bottom-0 left-1/2 w-px bg-zinc-800 -translate-x-1/2 opacity-20"></div>
        <div className="absolute left-0 right-0 top-1/2 h-px bg-zinc-800 -translate-y-1/2 opacity-20"></div>

        {/* Word Container */}
        <div className="flex items-center justify-center text-5xl sm:text-7xl md:text-8xl font-mono text-white tracking-wide">
          {/* Left Part - Flex End */}
          <div className="w-[45vw] flex justify-end text-zinc-300">
            {left}
          </div>

          {/* Red Center - Fixed Width */}
          <div className="text-red-500 font-bold mx-0.5">
            {center}
          </div>

          {/* Right Part - Flex Start */}
          <div className="w-[45vw] flex justify-start text-zinc-300">
            {right}
          </div>
        </div>
      </div>

      {/* Controls / Hints */}
      {showControls && (
        <div className="absolute bottom-12 w-full flex flex-col items-center gap-4 animate-in fade-in duration-500">
          <div className="flex gap-8 text-zinc-600">
            <button
              className="p-4 rounded-full border border-zinc-800 hover:bg-zinc-900 transition-all active:scale-95"
              onClick={(e) => {
                e.stopPropagation();
                setCurrentIndex(Math.max(0, currentIndex - 10));
              }}
            >
              <RotateCcw size={24} />
            </button>
            <button
              className="p-4 rounded-full border border-yellow-500/50 bg-yellow-500/10 text-yellow-400 hover:bg-yellow-500/20 transition-all active:scale-95 scale-110"
              onClick={(e) => {
                e.stopPropagation();
                setIsPlaying(!isPlaying);
              }}
            >
              {isPlaying ? <Pause size={32} fill="currentColor" /> : <Play size={32} fill="currentColor" />}
            </button>
            <button
              className="p-4 rounded-full border border-zinc-800 hover:bg-zinc-900 transition-all active:scale-95"
              onClick={(e) => {
                e.stopPropagation();
                setCurrentIndex(Math.min(words.length - 1, currentIndex + 10));
              }}
            >
              <FastForward size={24} />
            </button>
          </div>

          {/* Progress Bar */}
          <div className="w-64 h-1 bg-zinc-800 rounded-full mt-4 overflow-hidden">
            <div
              className="h-full bg-red-500 transition-all duration-300 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </div>

          <p className="text-zinc-600 text-[10px] uppercase tracking-widest mt-2">
            Tap to Pause • Swipe to Skip
          </p>
        </div>
      )}
    </div>
  );
};
