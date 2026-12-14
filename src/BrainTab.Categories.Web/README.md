# Categories web client

React and TypeScript client using the imported screen layouts from the supplied
`braintab.categories-fe-project.zip`. Profile creation and restoration use the
ASP.NET Core anonymous session. Room forms are available for presentation, with
a visible message when an action reaches the next integration phase.

## Development

Use Node.js 24 LTS. From this directory, run the following commands.

```powershell
npm ci
npm run dev
```

## Docker Compose

From the repository root, copy `.env.example` to `.env`, set
`POSTGRES_PASSWORD`, and start the complete local stack.

```powershell
docker compose up --build
```

Open `http://localhost:8080` for the React client. Nginx serves the production
bundle and forwards `/api` and `/hubs/game` to the `api` Compose service. The
API remains available directly at `http://localhost:5188` for Swagger and
diagnostics. Stop the stack with `docker compose down`.

Vite binds to `127.0.0.1` and proxies `/api` to `http://localhost:5188` by default.
Start the API and PostgreSQL using the repository's Docker Compose instructions.
The API requires a configured database for profile operations.

The server issues a Secure, HttpOnly, host-only session cookie. Use
`http://localhost:5173` for local development, where localhost receives the
browser's secure-context exception. Use the same hostname throughout the flow.
For a remote environment, serve the frontend and `/api` from one HTTPS origin.
Vite preview serves static files and does not supply the development API proxy.

To use the local ASP.NET development endpoint, set the proxy target before
starting Vite. The self-signed certificate is accepted by the development proxy.

```powershell
$env:BRAINTAB_API_URL = 'https://localhost:6301'
npm run dev
```

The initial GET `/api/profile` restores the server identity. HTTP 401 opens the
new-profile form. Other failures display a retry action. Creating a profile sends
only the trimmed nickname and avatar to POST `/api/profile`. The returned profile
is authoritative. Existing profiles are displayed read-only because this API
currently supports creation and retrieval. Identity and session tokens are never
written to browser storage by this client.

## Design previews

During development, append `?preview=home`, `create`, `join`, `waiting`, `round`,
`voting`, or `results` to the local URL. These isolated screens use presentation
fixtures and no-op actions. The production entry point excludes the preview route.
Invitation paths use `/join/{code}` and preserve the code in the join form.

Vite imports the supplied BrainTab hedgehog logo from `src/assets` and adds
a content hash to its production URL so replacing the artwork invalidates cached
copies. The five ImageGen animal avatars live in `public/assets`.
The avatar keys remain stable for saved profiles. The components retain the
initials and wordmark fallbacks for image loading errors.

The imported game view types are presentation models. API contracts live under
`src/api`. The generated Node game server and WebSocket client are excluded.

## Local typography and artwork

[fonts.css](src/fonts.css) loads variable WOFF2 files from [src/assets/fonts](src/assets/fonts).
The [Google Fonts text subsets](https://fonts.googleapis.com/css2?family=Commissioner:wght@400..700&family=Crimson+Pro:wght@600..700&family=Spline+Sans+Mono:wght@600..700&display=swap)
cover Latin and Latin Extended, including Č, Ć, Š, Ž and Đ. Vite hashes the
font files and copies [the licenses](public/licenses) into the production build.

The [Material Symbols Outlined subset](https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&icon_names=add,add_circle,arrow_back,arrow_forward,check,check_circle,close,cloud_done,content_copy,emoji_events,error,group,hourglass_top,how_to_vote,link,login,mail,person_add,play_arrow,remove,star,tag,wifi_off&display=block)
contains the 23 icon names used by the screens. When adding an icon, update the
sorted `icon_names` list in this link and replace the WOFF2 file with the one
referenced by the new stylesheet. Keep the weight and fill axes.

[The atlas pattern](src/assets/textures/atlas-frame.svg) is a local replacement
for the inaccessible background image in the design export. The app does not
contact Google to load fonts, icons or the pattern.

## Verification

```powershell
npm test
npm run build
```

Vitest covers cookie-based API requests, absent sessions, failures, restoration,
profile submission and all seven screen fixtures. The production build includes
strict TypeScript checking. Backend session integration tests reside in
`tests/BrainTab.Categories.IntegrationTests/Sessions` and require Docker.
