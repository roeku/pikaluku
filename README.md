# 🎮 pikaluku - Speed Reading Game for Reddit

**pikaluku** is a high-velocity speed reading training game built on Reddit using Devvit. Challenge yourself to read and comprehend posts from r/todayilearned at blazing speeds!

## ⚡ Quick Demo

1. Select a post from r/todayilearned
2. Set your reading speed (200-1200 WPM)
3. Watch words flash using RSVP technology with red-letter focus
4. Answer a comprehension question
5. Get ranked on the global leaderboard!

## 🚀 Tech Stack

- [Devvit](https://developers.reddit.com/): Reddit's developer platform for immersive apps
- [Vite](https://vite.dev/): Fast build tool and dev server
- [React 19](https://react.dev/): Modern UI library with hooks
- [Express](https://expressjs.com/): Backend API server
- [Tailwind CSS 4](https://tailwindcss.com/): Utility-first styling
- [TypeScript](https://www.typescriptlang.org/): Type-safe development
- [Redis](https://redis.io/): Leaderboard and stats storage
- [Lucide React](https://lucide.dev/): Beautiful icons

## 🎯 Features

- ✅ **Live Reddit Integration** - Pulls posts from r/todayilearned
- ✅ **RSVP Reading Engine** - Optimal Recognition Point (ORP) algorithm
- ✅ **AI Comprehension Quiz** - Tests understanding after reading
- ✅ **Global Leaderboard** - Compete with other speed readers
- ✅ **Rank Tiers** - Bronze → Silver → Gold → Diamond
- ✅ **Custom Text Input** - Practice with any text
- ✅ **Mobile Optimized** - 60fps+ on all devices

## 📖 Documentation

- **[IMPLEMENTATION_SUMMARY.md](./IMPLEMENTATION_SUMMARY.md)** - Complete implementation overview
- **[GAME_OVERVIEW.md](./GAME_OVERVIEW.md)** - Full game documentation & roadmap
- **[IMPLEMENTATION_GUIDE.md](./IMPLEMENTATION_GUIDE.md)** - Developer guide & API reference

## Getting Started

> Make sure you have Node 22 downloaded on your machine before running!

1. Run `npm create devvit@latest --template=react`
2. Go through the installation wizard. You will need to create a Reddit account and connect it to Reddit developers
3. Copy the command on the success page into your terminal

## Commands

- `npm run dev`: Starts a development server where you can develop your application live on Reddit.
- `npm run build`: Builds your client and server projects
- `npm run deploy`: Uploads a new version of your app
- `npm run launch`: Publishes your app for review
- `npm run login`: Logs your CLI into Reddit
- `npm run check`: Type checks, lints, and prettifies your app

## Cursor Integration

This template comes with a pre-configured cursor environment. To get started, [download cursor](https://www.cursor.com/downloads) and enable the `devvit-mcp` when prompted.
