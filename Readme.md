# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```


## Demo simulator administration

The demo simulator is paused by default after this update. Sign up or use an existing account, then grant that account the `ADMIN` role from the server workspace:

```bash
npm run db:migrate --workspace=server
npm run admin:promote --workspace=server -- user@example.com
```

Log out and log back in. An **Admin Console** link appears on the dashboard. Admins can start/resume, pause, and reset the demo match. Reset clears demo balls, predictions, chat messages, commentary, innings summaries, and pending match outbox events; it leaves the match at 0/0 in a paused state. Press **Start / Resume** to begin again.

Only authenticated `ADMIN` users can call `/api/admin/demo` control endpoints. Public match viewing, fan predictions, and fan chat remain separate from simulator control.

The simulator waits 3 seconds before its first delivery and uses a 3-second start-to-start cadence when database writes complete within the interval. If a write takes longer, the next delivery is delayed by a full interval rather than producing catch-up bursts.


## Independent AI providers and controls

Krikbuzz uses two separate Groq accounts. Configure both keys on the **server only**:

- `GROQ_CHAT_ASK_API_KEY`: Account 1, used by chat moderation and Ask Match.
- `GROQ_COMMENTARY_SUMMARY_API_KEY`: Account 2, used by ball commentary and innings summaries.

Default model for both Groq accounts: `openai/gpt-oss-20b`. You can override the accounts independently with their respective `GROQ_*_MODEL` environment variables.

Each account has its own model and rolling request budget (`GROQ_CHAT_ASK_MODEL`, `GROQ_CHAT_ASK_RPM`, `GROQ_COMMENTARY_SUMMARY_MODEL`, `GROQ_COMMENTARY_SUMMARY_RPM`). The defaults are deliberately conservative at 8 requests/minute per account. Set each RPM below the actual provider quota. Redis is used for a shared per-account limiter when `REDIS_URL` is configured; without Redis the limiter is process-local and is not shared between multiple server instances.

### Shared public AI controls

The public Match Centre exposes all four independent match-level switches to fans and admins for the `demo` match. The Admin Dashboard retains the same controls for admins; both interfaces update the same database settings, so changes are shared across viewers. Public endpoints are `GET /api/matches/demo/ai-settings` and `PATCH /api/matches/demo/ai-settings`. The public write endpoint is deliberately limited to the demo match; it does not grant access to simulator administration.

The four switches are:

1. **Chat moderation** — Account 1. When ON, every chat message is moderated by Groq when available. If the provider is missing or rate-limited, a conservative local filter blocks obvious abuse and personal information so chat remains available. When OFF, chat is intentionally unmoderated by AI.
2. **Ask Match** — Account 1. When ON, supported answers can be phrased by Groq using verified database facts. If unavailable, the verified rule-based answer is returned. When OFF, only rule-based answers/refusals are used.
3. **Ball commentary** — Account 2. When ON, the worker requests an LLM line for each delivery subject to the account's rate budget. When OFF or unavailable, deterministic commentary is still generated for every ball. This never blocks scoring or WebSocket delivery.
4. **Innings summary** — Account 2. When ON, the worker requests three LLM highlights at innings completion. When OFF or unavailable, three statistical highlights are generated locally.

The switches are stored on the Match record. Fans can change them through the public demo-only AI settings endpoint, while admins can continue using the protected admin endpoint. The public panel explains that controls exist both to demonstrate each AI capability and to conserve limited Groq API quota by disabling features that are not currently being demonstrated. The dashboard reports whether each account key is configured, but never returns key values. Queued commentary jobs re-read the current setting before making an LLM request.

Copy `server/.env.example` to `server/.env` and fill in the database, JWT, Redis and two Groq account values. Do not put provider keys in `client/.env`, frontend code, screenshots or public repositories. The checked-in example contains placeholders only.
