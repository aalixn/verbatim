# Verbatim

Live lecture transcription and notes, as a web app for iPhone.

Record a lecture or talk on your phone. Verbatim shows a live transcript, builds notes as the lecture goes, and writes clean final notes when you stop. English and Arabic both work: Arabic shows in Arabic script with the English underneath, and Qur'an verses are pulled from a Qur'an text service, so the wording is always correct.

## Set up (each person does this once)

1. Open the app link in **Safari** on your iPhone.
2. Tap **Share › Add to Home Screen**. It now opens full screen like an app.
3. Open **Settings** in the app and add your own API keys:
   - **Anthropic** (Claude, writes the notes): console.anthropic.com
   - **OpenAI** (transcription, about $0.27 per hour of audio): platform.openai.com
     or **ElevenLabs** (Scribe v2) if you prefer that engine
4. Tap **Test my keys**.

Keys are saved only on your phone and are sent only to the company they belong to.

## Using it

- Tap the red button when the lecture starts.
- **Keep the app open and the screen on.** iPhone pauses web-app recording when the phone locks or you switch apps. Turn the brightness down to save battery.
- **Mark** flags the current moment as important. **Pause** skips a break.
- Tap stop twice to finish. Final notes appear about a minute later.
- From a lecture: **Share .md** (to Notes, Files or Obsidian), copy, save the audio, or ask questions about it.

No signal? Recording keeps going, the audio is saved on the phone, and the transcript catches up when you're back online.

## How it works

- Audio is cut into ~20-second pieces at quiet moments and sent to the transcription engine (OpenAI `gpt-transcribe` with English and Arabic language hints, or ElevenLabs `scribe_v2`).
- Every couple of minutes, Claude Haiku updates the live notes. When you stop, Claude Sonnet (or Opus) writes the final notes from the full transcript.
- Claude never types Qur'an text. It inserts a placeholder like `{{quran 94:6}}`, and the app fills it in from alquran.cloud (Uthmani script, Saheeh International translation).
- Everything is stored on the phone (IndexedDB). There is no server.

Plain HTML, CSS and JavaScript with no build step. Host the folder on any HTTPS static host (e.g. GitHub Pages). The microphone only works over HTTPS.
