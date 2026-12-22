# Tranquility

Tranquility is a calm desktop workspace uniting a literary EPUB reading room with local speech dictation and read-aloud controls.

## Language

**Home**:
The default space-selection screen from which the user enters the **Library**, **Voice Design**, or the upcoming **Aurelius AI**.
_Avoid_: Landing Page, dashboard

**Aurelius AI**:
The upcoming AI space represented on **Home**, not yet available. Distinct from **Aurelius**, the constellation artwork associated with it.
_Avoid_: Using “Aurelius” alone for the space

**Library**:
The main catalog of books available to the user, organized across **Collections** and showing reading progress and **Annotation** counts.
_Avoid_: Library Shelf, E-Books view, Dashboard

**Collection**:
A user-defined grouping of books inside the **Library** that may contain child **Collections**.
_Avoid_: Section, folder, subcollection, nested folder, tag, shelf

**Reading Room**:
The focused workspace for reading a book, adjusting typography and page layout, and managing **Annotations**.
_Avoid_: Reader view, EPUB view, book viewer

**Annotation**:
Any reader-created mark attached to a book in the **Reading Room**, encompassing **Highlights**, **Notes**, and **Bookmarks**.
_Avoid_: Markup, margin item

**Highlight**:
A colored **Passage** marked inside the **Reading Room** using a color from the **Highlight Palette**.
_Avoid_: Underline, swatch mark

**Highlight Palette**:
The user-managed ordered collection of named colors stored in the **Library**, seeded with five stable-ID defaults, that **Highlights** reference and that syncs and backs up with the **Library**.
_Avoid_: Color catalog, swatch library, highlight color list

**Note**:
A user-written margin comment attached to a **Highlight** and its **Passage**.
_Avoid_: Comment, memo

**Bookmark**:
A saved page location in a book for quick return inside the **Reading Room**.
_Avoid_: Saved Page, pin

**Passage**:
A contiguous span of text selected by the user inside the **Reading Room**.
_Avoid_: Selection, excerpt, snippet

**Cloud Sync**:
Keeping the **Library**, including its **Custom Voices** and its EPUB, cover, and reference audio files, consistent across Macs through a connected **Sync Provider**.
_Avoid_: Cloud storage, remote cloud server, iCloud storage

**Sync Provider**:
The destination connected for **Cloud Sync**: Google Drive, iCloud Drive, or Another Folder.
_Avoid_: Cloud backend, storage provider, remote

**Cloud Summary**:
The compact read-only totals of active books and **Custom Voices** stored in the cloud by **Cloud Sync** on the connected **Sync Provider**, computed from merged remote snapshots.
_Avoid_: Remote Books, remote book list, cloud file browser, encrypted names

**Settings**:
The configuration workspace for inference worker status, general preferences, Appearance (**App Theme** and **Reader Theme** customization), **Dictation**, and **Read-Aloud** parameters.
_Avoid_: Model Deck, Preferences panel

**App Theme**:
The visual appearance of Tranquility's windows and controls. `Light` uses the Light Theme slot, `Dark` uses the Dark Theme slot, and `System` follows the macOS appearance between the two slots. Each slot resolves to a custom App Theme with a Standard, Light, or Dark base and curated color roles, or the built-in Default Light/Default Dark appearance. Custom App Themes can instead be used as one `Single Theme` forced override that applies in every Mode. Custom variants are adjectives, not separate nouns.
_Avoid_: App skin, window skin, color catalog

**Reader Theme**:
The page colors used for the **Reading Room** reading surface and EPUB content. `Light` uses the Light Theme slot, `Dark` uses the Dark Theme slot, and `System` follows the macOS appearance between the two slots. Each slot resolves to a custom Reader Theme with a Standard, Light, or Dark base and curated page roles, or the built-in Paper/Obsidian default appearance. `Warm` is a built-in override, and custom Reader Themes can instead be used as one `Single Theme` forced override that applies in every Mode. Custom variants are adjectives, not separate nouns.
_Avoid_: Page palette, book theme, reader skin

**Dictation**:
Speech-to-text transcription of spoken audio into text using a **Dictation Engine**.
_Avoid_: Voice typing, STT capture

**Dictation Engine**:
The backend system that converts spoken audio into text for **Dictation**, such as Apple on-device speech recognition. Distinct from **Speech Engine**, which converts text into spoken audio for **Read-Aloud**.
_Avoid_: STT engine, STT provider, speech recognition provider, STT backend

**Read-Aloud**:
Text-to-speech playback of written text.
_Avoid_: Speech synthesis; use “Narration” only for per-book **Narration Settings** and their controls, not as a synonym for the Read-Aloud feature

**Read-Aloud Highlight**:
The transient visual highlight that follows the sentence currently being spoken during **Read-Aloud**.
_Avoid_: TTS highlight, sentence highlighting, karaoke highlight

**Pronunciation Lexicon**:
A **Settings**-managed collection of word or phrase → phonetic respelling entries applied only to **Read-Aloud** synthesis without altering the EPUB text.
_Avoid_: Pronunciation Lab, respelling manager, pronunciation dictionary, pronunciation guide

**Paragraph**:
A filtered contiguous block-level speech unit produced by **Read-Aloud** sentence extraction (`p`, headings `h1`–`h6`, `li`, each block inside `blockquote`, table cells `td`/`th`, `pre`, or a direct inline run around nested blocks in a `div`) used for Previous/Next Paragraph navigation.
_Avoid_: Text chunk, speech block

**Overlay Pill**:
The compact, non-focusable floating status capsule that displays live **Dictation** and **Read-Aloud** state over other windows.
_Avoid_: Ambient Pill, status bar, HUD

**Narration Settings**:
Per-book **Read-Aloud** overrides for a book's **Speech Engine**, **Voice**, speed, and expressiveness, stored as sync-ready Library data and inheriting global **Settings** defaults when unset.
_Avoid_: Book voice profile, per-book TTS settings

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
