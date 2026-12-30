# Singsong-E

Singsong-E is a Next.js music studio for drafting songs, editing session details, previewing audio ideas, and exporting deliverables from one workspace. The core flow is:

1. Generate a structured song draft from a prompt.
2. Edit lyrics, arrangement, production notes, and mix notes in one screen.
3. Import or generate audio, trim it, add fades and markers, and export the result.

The live product entry points are the landing page at `/` and the studio at `/app/workspace`.

## What the Project Includes

- The studio: a multitrack timeline in `components/timeline/TimelineEditor.tsx` (AI sketches and full songs, MIDI clips for 71 instruments, audio import and recording, stem splitting, mixing and WAV export; projects save in the browser)
- Optional finished audio from ACE-Step on RunPod through `/api/workspace/produce`
- Older endpoints from the previous studio (`/api/workspace/song-studio`, `music-generate`, `music-projects`) are no longer used by any page
- Optional Clerk auth, Prisma persistence, and Stripe billing for premium flows

## Stack

- Next.js 15 App Router
- React 19
- TypeScript
- Prisma
- Clerk
- Stripe
- External music generation provider support, including RunPod-style endpoints

## Local Setup

### 1. Install dependencies

```bash
npm install
```

`postinstall` runs `prisma generate` automatically.

### 2. Create `.env.local`

Use the smallest configuration that matches the demo you want to run.

Minimal local studio setup:

```env
OPENAI_API_KEY=your_openai_key
```

Notes:

- `OPENAI_API_KEY` improves song-draft generation, but the app still has a fallback draft builder if the model call fails.
- No database is required for the simplest local demo if you do not enable Clerk auth.
- No external music provider is required for the simplest local demo because the studio can fall back to a synthetic preview flow.

Optional auth and persistence:

```env
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key
CLERK_SECRET_KEY=your_clerk_secret_key
DATABASE_URL=your_database_url
```

Optional premium billing:

```env
STRIPE_SECRET_KEY=your_stripe_secret_key
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_secret
STRIPE_PREMIUM_PRICE_ID=your_stripe_price_id
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Optional real music generation provider:

```env
MUSIC_GENERATION_ENDPOINT=https://your-provider-endpoint
MUSIC_GENERATION_API_KEY=your_provider_key
```

RunPod-style configuration is also supported:

```env
MUSIC_GENERATION_ENDPOINT_ID=your_runpod_endpoint_id
RUNPOD_API_KEY=your_runpod_api_key
MUSIC_GENERATION_USE_RUN=1
MUSIC_GENERATION_TIMEOUT_MS=180000
MUSIC_GENERATION_POLL_MS=1500
```

### 3. Start the app

```bash
npm run dev
```

Open `http://localhost:3000`.

## How to Run the Project

### Fastest demo path

If you want the shortest path to a working demo:

1. Add `OPENAI_API_KEY` to `.env.local`.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open `http://localhost:3000/app/workspace`.
5. Enter a song type and creative direction.
6. Generate a draft and use the built-in editor.

This path does not require Clerk, Stripe, Prisma migrations, or a live music-generation backend.

### Full local feature path

If you want auth, premium state, and cloud-backed user data:

1. Add Clerk keys.
2. Add `DATABASE_URL`.
3. Run your Prisma migrations.
4. Add Stripe keys if you want to exercise premium checkout.
5. Add music provider settings if you want real audio generation instead of the synthetic fallback.

## Sample Data

No seed dataset is required to evaluate the main studio flow.

- For prompt-to-draft testing, type any song request such as `cinematic synth-pop anthem for a late-night drive`.
- For audio editing, upload any short local audio file into the workspace.
- For provider-free demos, use the built-in synthetic preview path instead of configuring an external music endpoint.

Suggested evaluator prompts:

- `moody alt-pop song about missing the last train home`
- `uplifting summer house track for a rooftop party`
- `dark trap anthem with a sparse hook and dramatic chorus`

## Useful Commands

```bash
npm run dev
npm run build
npm run start
```

The repo also contains legacy smoketest and research scripts, but they are not required to run the main Singsong-E studio experience.

## Key Technical Decisions

### 1. Keep the product centered on one studio surface

The repo previously contained multiple overlapping narratives. The product-facing decision was to center the experience on a single music workspace instead of presenting unrelated experiments as the main story.

### 2. Preserve graceful fallback behavior

Two fallback choices make the project easier to evaluate:

- Song drafting falls back to a deterministic draft builder if the LLM path fails.
- Audio generation can fall back to a synthetic preview path when no external provider is configured.

That means judges can still run and inspect the core workflow without reproducing the full production stack.

### 3. Make premium infrastructure optional, not blocking

Clerk, Prisma, and Stripe support the premium workflow, but they are not required to understand or test the main studio interaction loop. This keeps the evaluation path short while preserving a realistic growth path for the product.

## How GPT-5.6 and Codex Were Used

This project was developed with explicit AI-assisted iteration, and that should be evaluated as part of the implementation quality.

### Where Codex accelerated the workflow

- Converting product ideas into working route handlers and typed UI flows faster than manual boilerplate authoring
- Tightening API contracts and fallback behavior around song drafting and music-generation integration
- Refactoring product messaging so the repo story matches the actual shipped experience
- Speeding up repetitive implementation work such as wiring requests, shaping payloads, and revising setup documentation

### Where key decisions were made by the team, not delegated blindly

- Choosing to make the studio the primary product surface
- Deciding that fallback behavior was essential for judge-friendly local evaluation
- Keeping auth, billing, and real provider integrations optional so setup stays practical
- Defining the product constraint that generated content should remain original rather than imitate named artists or copyrighted songs

### How GPT-5.6 was used

- Rapidly exploring product framing and workflow options
- Stress-testing prompt design for structured song-draft output
- Comparing implementation approaches before committing to the simpler studio-first architecture
- Helping turn rough product intent into concrete acceptance criteria for routes and UI behavior

### How Codex was used

- Implementing and iterating on code changes inside the repository
- Refactoring existing code toward a clearer, runnable product path
- Updating project documentation so setup and judging criteria are explicit
- Accelerating debugging and integration passes across frontend and backend slices

The important point is that AI assistance increased iteration speed, but the core product decisions, fallback strategy, and evaluation path were still intentionally chosen and constrained.

## Evaluation Notes for Judges

The best way to evaluate Singsong-E locally is to focus on the studio at `/app/workspace`.

What to check:

- Can a user go from prompt to structured song draft quickly?
- Is the editing surface coherent enough to support real iteration?
- Does the project remain usable even when optional infrastructure is absent?
- Are the integration boundaries for auth, billing, and music generation clear and practical?

## Project Status

Singsong-E is currently best understood as a focused music-studio product with optional premium and provider-backed extensions, not as a generic multi-experiment sandbox.
