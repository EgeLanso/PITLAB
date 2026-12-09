# PITLAB

A responsive, dark motorsport/studio utility hub with a race-fuel planner, Blender render-time estimator, and an optional Groq strategy assistant.

## Project layout

- `index.html`, `styles.css`, `app.js`, `calculations.js`, `config.js` — static frontend (GitHub Pages compatible)
- `assets/` — Blender mark PNG/SVG and favicon assets
- `backend/` — separate Node.js API service; the Groq key stays server-side
- `.env.example`, `.gitignore` — environment template and secret exclusions

## Run the frontend locally

Serve the project root with any static server. For example, with Python:

```bash
python -m http.server 5500
```

Open `http://localhost:5500`. Calculator tools work without a backend. All fields intentionally start empty.

## Enable Groq AI (separate backend)

1. Use Node.js 20 or newer.
2. In `backend/`, create a `.env` file based on the root `.env.example` (or configure the same variables in your hosting provider). Set `GROQ_API_KEY` to your Groq API key. Optionally set `GROQ_MODEL` to a model available to your Groq account.
3. Run `node server.js` from `backend/` (default port `8787`). Check `GET /health`.
4. Deploy the `backend/` directory as a separate Node service. Configure `GROQ_API_KEY`, `GROQ_MODEL`, `PORT`, and `ALLOWED_ORIGINS` as host environment variables. Do not commit `.env`.
5. Set `window.PITLAB_CONFIG.API_BASE_URL` in the public `config.js` to the backend's HTTPS origin. This URL is public; the API key is not.
6. Set `ALLOWED_ORIGINS` on the backend to the exact GitHub Pages origin, e.g. `https://your-username.github.io` (or `https://your-username.github.io/your-repository` is still the same origin). Restart/redeploy the backend.

The backend calls Groq’s OpenAI-compatible Chat Completions API (`/openai/v1/chat/completions`) with `GROQ_MODEL` (default `llama-3.3-70b-versatile`). The API applies basic per-IP rate limiting, input validation, request size limits, CORS origin checks, a timeout, and no-store response headers. For production/high traffic, add provider-side spend limits, stronger distributed rate limiting, monitoring, and abuse protection at the hosting layer.

## Deploy frontend to GitHub Pages

1. Push the frontend files and `assets/` to a GitHub repository. The backend can be kept in the same repository under `backend/`, but deploy it separately.
2. In GitHub: **Settings → Pages → Build and deployment → Deploy from a branch**, choose the branch and `/ (root)` folder.
3. Wait for the Pages URL, then configure that origin in backend `ALLOWED_ORIGINS`.
4. Set the backend URL in `config.js` and commit that public URL change. Never put a key or `.env` file in the frontend repository.

## Fuel calculation assumptions

- Time-based race laps are estimated with `ceil(race minutes × 60 / average lap seconds)`.
- Safety laps and formation-lap fuel are added to the required total when enabled.
- Recommended fuel stops are the greater of the mandatory stop count and the stops needed to keep average stint fuel within tank capacity. This is a planning estimate, not a lap-by-lap pit-window optimizer.
- Check the game/series rules, refuelling limits, formation procedure, and actual fuel consumption before racing.

## Blender asset note

The supplied PNG and favicon are a rasterized Blender mark derived from the Simple Icons Blender glyph, using Blender's orange brand color. The official Blender logo is a registered trademark; use is subject to the Blender Foundation's [logo guidelines](https://www.blender.org/about/logo/). PITLAB is independent and is not affiliated with or endorsed by Blender.
