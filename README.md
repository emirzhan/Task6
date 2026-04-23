# Museboard

Museboard is a no-login collaborative drawing board built with ASP.NET Core, native WebSockets, and a polished vanilla JavaScript canvas UI.

## Features

- Instant nickname entry, board creation, and board joining with no registration.
- Realtime collaborative drawing through WebSockets.
- Persistent board storage in `Data/boards.json`.
- Multiple pages with preview thumbnails, add, and remove controls.
- Drawing tools: pen, line, rectangle, circle, text, color, fill color, and stroke size.
- Eraser tool for removing existing elements.
- Nickname-based soft permissions: Viewer, Editor, Curator, Owner.
- Thumbnail previews in the board list.
- Zoomable and scrollable full-window drawing canvas.
- JPEG export for the active page.

## Run Locally

```powershell
dotnet run
```

Open the printed localhost URL http://localhost:5000 in two browser windows with different nicknames to test realtime collaboration.

## Deploy to Render

1. Push this folder to a GitHub repository.
2. In Render, choose **New** -> **Web Service** and connect the repository.
3. Select **Docker** as the runtime/language. Render will use the root `Dockerfile`.
4. Keep the Free plan for a demo, or use a paid instance with a persistent disk for long-lived drawing storage.
5. Click **Deploy**. Render will give you a public `https://*.onrender.com` URL.

The app reads Render's `PORT` environment variable automatically. If you add a persistent disk, mount it at `/app/Data` so `Data/boards.json` survives restarts and redeploys.
