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

Open the printed localhost URL in two browser windows with different nicknames to test realtime collaboration.

## Deploy

This project has no external package dependencies beyond the ASP.NET Core shared framework. It targets `.NET 8` and can be deployed to any standard ASP.NET Core host.
