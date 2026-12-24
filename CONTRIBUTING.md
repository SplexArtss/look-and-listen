# Contributing

Two kinds of help are especially useful.

**False alarms and misses.** Did a tool complain about something that is fine, or miss something that is broken? Send the smallest example that shows it. For `check-page` that is an HTML file in `test/fixtures/clean` or `test/fixtures/broken`. For `check-sound`, `watch-video` and `film-page` it is a few lines in the test that make the sound, video or page. That is a complete pull request, even without the fix.

**New skills.** A skill fits here if it lets Claude look at or measure something it otherwise has to guess. Checklists without a tool do not fit. A skill needs:

- `skills/<name>/SKILL.md` with a description that says when to use it, and an honest list of what it does not cover
- scripts that run with Node 22 and programs people already have, without `npm install`
- a test with one example that is broken on purpose and one that is fine

Format the code with `npx prettier@3.10.3 --write skills test` and run `node test/run.mjs` before you send it, or `node test/run.mjs check-sound` for one part. You need Node 22, ffmpeg and Chrome, Edge or Chromium.

`browser.mjs` and `serve.mjs` exist once in every skill that needs them, because each skill has to work alone. Change all copies together, a test compares them.

Tools, AI included, are fine. You answer for what you send in: you have read it, run it and can explain it.
