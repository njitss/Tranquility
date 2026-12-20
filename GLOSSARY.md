# Tranquility

Tranquility is a calm desktop workspace uniting a literary EPUB reading room with local speech dictation and read-aloud controls.

## Language

**Library**:
The main catalog of books available to the user, organized across **Collections** and showing reading progress and **Annotation** counts.
_Avoid_: Library Shelf, E-Books view, Dashboard

**Collection**:
A user-defined grouping of books inside the **Library**.
_Avoid_: Section, folder, tag, shelf

**Reading Room**:
The focused workspace for reading a book, adjusting typography and page layout, and managing **Annotations**.
_Avoid_: Reader view, EPUB view, book viewer

**Annotation**:
Any reader-created mark attached to a book in the **Reading Room**, encompassing **Highlights**, **Notes**, and **Bookmarks**.
_Avoid_: Markup, margin item

**Highlight**:
A colored **Passage** marked inside the **Reading Room** using one of Tranquility's five highlight colors.
_Avoid_: Underline, swatch mark

**Note**:
A user-written margin comment attached to a **Highlight** and its **Passage**.
_Avoid_: Comment, memo

**Bookmark**:
A saved page location in a book for quick return inside the **Reading Room**.
_Avoid_: Saved Page, pin

**Passage**:
A contiguous span of text selected by the user inside the **Reading Room**.
_Avoid_: Selection, excerpt, snippet

**Settings**:
The configuration workspace for inference worker status, general preferences, **Dictation**, and **Read-Aloud** parameters.
_Avoid_: Model Deck, Preferences panel

**Dictation**:
Speech-to-text transcription of spoken audio into text.
_Avoid_: Voice typing, STT capture

**Read-Aloud**:
Text-to-speech playback of written text.
_Avoid_: Speech synthesis; use “Narration” only for per-book **Narration Settings** and their controls, not as a synonym for the Read-Aloud feature

**Paragraph**:
A filtered contiguous block-level speech unit produced by **Read-Aloud** sentence extraction (`p`, headings `h1`–`h6`, `li`, each block inside `blockquote`, table cells `td`/`th`, `pre`, or a direct inline run around nested blocks in a `div`) used for Previous/Next Paragraph navigation.
_Avoid_: Text chunk, speech block

**Overlay Pill**:
The compact, non-focusable floating status capsule that displays live **Dictation** and **Read-Aloud** state over other windows.
_Avoid_: Ambient Pill, status bar, HUD

**Narration Settings**:
Per-book **Read-Aloud** overrides for a book's **Speech Engine**, **Voice**, speed, and expressiveness, stored as sync-ready Library data and inheriting global **Settings** defaults when unset.
_Avoid_: Book voice profile, per-book TTS settings

**Pronunciation Lexicon**:
A mapping of words or phrases to readable phonetic respellings applied before **Read-Aloud** synthesis.
_Avoid_: Pronunciation dictionary, pronunciation guide

**Speech Engine**:
A backend system that converts text into spoken audio for **Read-Aloud**, such as Kokoro, Qwen3-TTS, or Apple system voices.
_Avoid_: TTS provider, synthesizer, audio backend

**Voice**:
A named speaker identity available within a **Speech Engine**.
_Avoid_: Speaker, persona, voice preset

**Model**:
The downloadable weights package required by a **Speech Engine** to synthesize speech locally.
_Avoid_: Checkpoint, weights bundle, voice pack

**Voice Design**:
The workspace where users create, audition, and manage **Custom Voices** from text descriptions or reference audio.
_Avoid_: Voice studio, cloning lab, voice creator

**Custom Voice**:
A user-created **Voice** generated from a text description or cloned from reference audio for use in **Read-Aloud**.
_Avoid_: Cloned voice, voice profile, saved voice preset

**Zen Mode**:
A distraction-free **Reading Room** state that hides navigation chrome, page numbers, and the idle **Read-Aloud** control until dismissed.
_Avoid_: Focus mode, minimal mode, immersive view
