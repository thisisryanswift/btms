# BTMS - Better Tab & Session Manager

> 🧠 An AI-first Chrome extension for intelligent browser session management

## 🎉 Project Status

**✅ Feature Complete!** All 11 EPICs completed.

BTMS is a modern, AI-powered browser extension that makes managing browser sessions invisible, intelligent, and delightful.

## ✨ Features

### Core Session Management
- **Save Sessions** - Capture all open tabs with one click
- **Restore Sessions** - Reopen entire sessions in new windows
- **Lazy Restore** - Unload background tabs right after restoring them, until clicked (saves memory)
- **Private Windows** - Reopened as private windows, only when BTMS is allowed in Incognito
- **View Sessions** - Browse saved sessions with expandable details
- **Edit Sessions** - Modify session names and tags
- **Delete Sessions** - Remove sessions with confirmation dialog
- **Session Search** - Filter by name, tags, or tab content with debounce

### AI-Powered Features
- **Smart Naming** - AI generates meaningful session names based on tab content
- **Chrome Built-in AI** - Uses local Gemini Nano (no API keys, free, private)
- **AI Response Caching** - Cached results for better performance
- **Rule-based Fallback** - Works even when AI isn't available

### Additional Features
- **Snapshots** - Automatic recovery copies of your open tabs, kept separate from your saved Sessions:
  - periodically (every 15 minutes by default), skipped when nothing changed
  - when a window closes
  - when Chrome starts, covering whatever was open when it last quit or crashed
- **Snapshot Limit** - Only the newest Snapshots are kept (20 by default); promote one to a Session to keep it
- **Import/Export** - Backup and restore sessions as JSON files
- **Manager** - Full-tab view of Sessions, Snapshots, and Settings (theme, capture and restore, AI, Snapshots, privacy)
- **Dark Mode** - Full dark mode support throughout


## 🚀 Quick Start

### Prerequisites
- Chrome 127+ (for Chrome Built-in AI support)
- Node.js 18+

### Installation

```bash
# Clone the repository
git clone https://github.com/thisisryanswift/btms.git
cd btms

# Install dependencies
npm install

# Start development server
npm run dev
```

This will open Chrome with the extension loaded. The Side Panel opens when you click the BTMS icon.

### Build for Production

```bash
npm run build
```

Output will be in `.output/chrome-mv3/`

## 🧪 Testing

```bash
# Type-check
npm run typecheck

# Run tests in watch mode
npm run test

# Run tests once
npm run test:run

# Run with UI
npm run test:ui
```

### Browser smoke test

`npm run test:e2e` builds the extension and drives it in a real Chromium: loading, saving and restoring
a Session, keeping private windows private, and waking a stopped service worker. It takes about 15
seconds, uses a throwaway profile and needs no display or network. It is separate from `npm test`.

```bash
npx playwright install chromium       # once, to download the browser
npm run test:e2e

HEADED=1 npm run test:e2e             # watch it run
HEADED=1 xvfb-run -a npm run test:e2e # full browser UI on a machine without a display
```

## 📁 Project Structure

```
btms/                          # Project root (flat WXT structure)
├── entrypoints/               # Extension entry points
│   ├── options.open-in-tab/   # Manager (full tab)
│   ├── sidepanel/             # Main UI (Side Panel)
│   └── background.ts          # Service worker for Snapshots
├── src/
│   ├── components/            # React components
│   │   ├── SidePanelApp.tsx   # Side Panel
│   │   └── manager/           # Manager: Sessions, Snapshots, Settings tabs
│   ├── hooks/                 # TanStack Query hooks
│   ├── lib/                   # Shared utilities
│   ├── services/              # AI, Sessions, Snapshot recovery, Import/Export, Settings
│   ├── types/                 # TypeScript types
│   ├── test/                  # Test setup and mocks
│   └── tests/                 # Tests
├── e2e/                       # Browser smoke test (Playwright)
├── docs/                      # Documentation
├── wxt.config.ts              # WXT configuration
├── vitest.config.ts           # Test configuration
└── package.json
```

## 🛠️ Tech Stack

| Component | Technology |
|-----------|-----------|
| **Build Tool** | WXT 0.20.13 |
| **UI Framework** | React + TypeScript |
| **Styling** | Tailwind CSS |
| **State Management** | TanStack Query |
| **Testing** | Vitest + Testing Library |
| **Primary AI** | Chrome Built-in AI (Gemini Nano) |
| **Fallback AI** | Rule-based service |
| **Storage** | `chrome.storage.local` (Sessions, Snapshots, Live State), `chrome.storage.sync` (settings) |

## 🧠 Chrome Built-in AI

BTMS uses Chrome's experimental Built-in AI feature (Gemini Nano) for on-device AI processing. This provides:
- **Free** - No API keys or subscriptions needed
- **Private** - All processing happens locally on your device  
- **Fast** - No network latency after initial model download

### Enable Chrome AI

To unlock AI-powered session naming, summaries, and tags:

1. **Open Chrome Flags** - Navigate to `chrome://flags`

2. **Enable these two flags:**

   | Flag | Set To |
   |------|--------|
   | `#optimization-guide-on-device-model` | **Enabled BypassPerfRequirement** |
   | `#prompt-api-for-gemini-nano` | **Enabled** |

3. **Restart Chrome** - Click the "Relaunch" button

4. **Download the Model** - Navigate to `chrome://components`, find "Optimization Guide On Device Model", and click "Check for update"

5. **Verify** - Open DevTools Console (`F12`) and run:
   ```javascript
   await LanguageModel.availability()
   // Should return: "readily" or "available"
   ```

> 💡 **Note**: The model is ~1.5-2GB and downloads automatically on first use. First AI call may be slow.

### Without Chrome AI

BTMS works without Chrome AI! When AI is unavailable, it automatically falls back to a **rule-based naming system** that:
- Analyzes domains (e.g., "github", "stackoverflow")
- Identifies topics (development, shopping, research)
- Generates sensible session names from tab patterns

You'll still get intelligent session names – just without the Gemini Nano magic.

See `docs/guides/chrome-ai-setup-linux.md` for detailed platform-specific instructions.


## 📋 Documentation

- [Glossary](GLOSSARY.md) and [decision records](docs/adr/) - How v0.2 works
- [Implementation Plan](docs/planning/implementation-plan.md) - Original v0.1 plan (historical)
- [Chrome AI Setup](docs/guides/chrome-ai-setup-linux.md) - Enable Chrome Built-in AI
- [Chrome AI Usage](docs/guides/chrome-ai-usage.md) - API patterns and examples
- [Tab Session Manager Analysis](docs/research/01-tab-session-manager-analysis.md) - Inspiration
- [AI Opportunities](docs/research/02-ai-opportunities.md) - AI feature ideas
- [Project Vision](docs/research/03-project-vision.md) - Technical decisions

## 🤖 For AI Assistants

See [AGENTS.md](AGENTS.md) for comprehensive context including:
- Architecture decisions
- Code patterns
- Chrome AI API usage
- Common pitfalls

## 📊 Browser Support

| Browser | Support |
|---------|---------|
| Chrome 127+ | ✅ Full support (with AI) |
| Chrome < 127 | ✅ Works (AI fallback) |
| Edge | ✅ Works (AI fallback) |
| Brave | ✅ Works (AI fallback) |
| Arc | ✅ Works (AI fallback) |
| Firefox | ❌ Not supported |

## 📝 License

MIT - Personal project

---

*Built with curiosity and AI ☕🤖*
