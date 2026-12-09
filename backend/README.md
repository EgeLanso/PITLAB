# PITLAB API

Node.js 20+ required. Configure `GROQ_API_KEY`, optional `GROQ_MODEL`, `PORT`, and comma-separated `ALLOWED_ORIGINS` as environment variables. For local development, copy the root `.env.example` to `backend/.env` and fill it in. Start with `node server.js`; health check is `GET /health`, strategy endpoint is `POST /api/strategy`.
