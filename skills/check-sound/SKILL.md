---
name: check-sound
description: Use for every question about sound - is this file damaged, can it ship, why does it crackle, pop or stay silent, is it too loud or too quiet - and after making or changing any sound, whether Web Audio, effects, music, voice, a soundtrack or an ffmpeg mix. Do this instead of astats, volumedetect or an own script, they miss clicks. Reads audio and video files or records what a web page plays, finds clicks, clipping, dropouts, bad loops, wrong loudness and phase faults, and draws a picture of the sound that Claude can look at.
allowed-tools: Bash(node *check.mjs *), Read
---

# Check a sound

You cannot hear. Without measuring, "the sound works" only means that no error was thrown.

## 1. Run it

A file, or several (WAV, MP3, FLAC, OGG, M4A, MP4, WebM):

```
node "${CLAUDE_SKILL_DIR}/scripts/check.mjs" music.wav video.mp4
```

What a page plays, whether it uses Web Audio, `<audio>` or `<video>`:

```
node "${CLAUDE_SKILL_DIR}/scripts/check.mjs" <url | file.html | folder> --page --press "#play" --seconds 10
```

It needs Node 22 and an installed Chrome, Edge or Chromium, nothing else.

| Option | When |
| --- | --- |
| `--loop` | The file is meant to repeat. Checks whether the end meets the beginning. |
| `--target -14` | Wanted loudness in LUFS. Video and music platforms about -14, podcasts -16, TV -23. |
| `--against right.wav` | There is an example it should sound like. Says what is brighter, darker, louder. |
| `--press "text=Start"` | The page needs a click first. Repeat the option for several clicks. |
| `--save heard.wav` | Keeps the recording of the page, so that the user can listen to it. |

## 2. Look at the picture

Read it. From top to bottom: the curve, the loudness, and all frequencies over time (low at the bottom, bright is loud).

- Vertical lines from bottom to top are clicks or drum hits. Red marks in the curve are the damaged places.
- Even lines side by side are a tone with overtones. A cloud is noise.
- Exactly the same pattern again and again is heard as artificial, even if every single sound is good.
- Compare it with what should be there: does it start when it should, does it fade, is there a gap?

The green marks and the line `starts` say when something begins. Use them to check whether sounds fit an animation or a cut.

## 3. Judge, then fix

`clicks` are nearly always real. The usual reasons:

- A sound or a gain is switched at once. Fade over 5 to 20 ms: `gain.setTargetAtTime(0, t, 0.01)`, or `afade` in ffmpeg.
- A square or sawtooth wave controls a volume. Send it through a lowpass first.
- A sample is cut in the middle of a wave.

`clipping` and `too-hot`: make the parts quieter before they are added up. A limiter at the end only hides it.

Old-style game sounds may have flat tops on purpose. Say so instead of "fixing" them.

Then run it again.

## 4. Report

Say what you measured and what you changed. Then ask the user to listen, and say to what: the place in seconds, and what you are unsure about.

Never write that something sounds good, natural or pleasant. Numbers show damage, not beauty. The tool also does not know whether speech can be understood, whether a tune is in key, or how it sounds on a phone.
