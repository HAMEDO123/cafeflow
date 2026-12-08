# Status animations

Short looping clips of the CafeFlow barista character (black t-shirt and cap), shown on the customer's
order-tracking screen and a few empty states. The `StatusAnimation` component
(`src/components/menu/status-animation.tsx`) plays a clip when its file is in this folder; when it
isn't, it falls back to the floating cup / logo with a CSS steam animation. Nothing else needs to change.

## File names

| File | Shown when |
|---|---|
| `received.mp4` | The order (or an "add more" round) was sent and waits for the waiter |
| `confirmed.mp4` | The waiter just accepted it (plays for about 2.5 s, then moves on to preparing) |
| `preparing.mp4` | The order is in the kitchen |
| `ready.mp4` | The order is ready or served |
| `callWaiter.mp4` | The guest called the waiter (tracking screen, while the call is open) |
| `empty.mp4` | Empty cart, no search results |
| `loading.mp4` | Optional: a loading state |

- Use the exact names above (the case matters: `callWaiter`).
- `.webm` is also accepted (`received.webm`); if both exist, the browser picks webm first and falls back to mp4.
- Format: square (1:1), 480p or 720p, 3 to 5 seconds, **no audio track needed** (clips always play muted),
  **pure black background** (`#000`) so they blend into the page, and the last frame should loop back to the first.
- Keep each file small (under about 1.5 MB) so it starts quickly on a phone: H.264 mp4, CRF 26 to 30, or VP9 webm.

## Adding or replacing a clip

Drop the file here. It shows up on the next page load, in development and in production alike: this
folder is served from disk by `src/app/media/[...path]/route.ts` (through the `/animations/*` rewrite in
`next.config.ts`), so no rebuild or restart is needed.

## Without a background

`<name>-clear.webm` (VP9 with transparency) and `<name>-clear.webp` (animated, for iPhone / Safari) are the
cut-out version of a clip. When both are here they are played instead of the mp4, straight on the page in
both themes, with no black box. Replacing an mp4 means making its cut-out again (or deleting the two files).
