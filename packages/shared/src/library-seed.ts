import { ROMAN_EMPEROR_BOOK } from "./library-seed-roman-emperor.js";
import type { Book, Bookmark, Collection, Highlight, Note } from "./library.js";

export const SEED_COLLECTIONS: readonly Collection[] = [
  {
    id: "col-philosophy",
    name: "Philosophy & Space",
    createdAt: "2026-11-15T10:00:00.000Z",
  },
  {
    id: "col-essays",
    name: "Essays & Criticism",
    createdAt: "2026-11-18T11:30:00.000Z",
  },
  {
    id: "col-fiction",
    name: "Fiction & Classics",
    createdAt: "2026-11-20T09:00:00.000Z",
  },
];

export const SEED_BOOKS: readonly Book[] = [
  {
    id: "book-poetics-of-space",
    title: "The Poetics of Space",
    author: "Gaston Bachelard",
    category: "Philosophy",
    coverTone: "sage",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-philosophy", "col-essays"],
    totalPages: 210,
    currentPage: 142,
    progressPercent: 68,
    currentChapterId: "poetics-ch-04",
    currentCfi: "epubcfi(/6/8!/4/2/1:0)",
    resumeQuote:
      "Every corner in a house, every angle in a room, every inch of secluded space in which we like to hide, or withdraw into ourselves, is a symbol of solitude for the imagination.",
    annotationCount: 0,
    addedAt: "2026-11-16T08:00:00.000Z",
    lastOpenedAt: "2026-12-10T09:30:00.000Z",
    chapters: [
      {
        id: "poetics-ch-01",
        title: "I. The House. From Cellar to Garret",
        order: 1,
        startPage: 3,
        endPage: 37,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 3,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "If I were asked to name the chief benefit of the house, I should say: the house shelters daydreaming, the house protects the dreamer, the house allows one to dream in peace.",
              "The house is one of the greatest powers of integration for the thoughts, memories and dreams of mankind.",
            ],
          },
          {
            pageNumber: 4,
            cfi: "epubcfi(/6/2!/4/4/1:0)",
            paragraphs: [
              "Past, present and future give the house different dynamisms, which often interfere, at times opposing, at others, stimulating one another.",
              "Without the house, man would be a dispersed being. It maintains him through the storms of the heavens and through those of life.",
            ],
          },
        ],
      },
      {
        id: "poetics-ch-01-sub",
        title: "The Verticality of Dwelling",
        order: 2,
        startPage: 17,
        endPage: 37,
        parentChapterId: "poetics-ch-01",
        pages: [
          {
            pageNumber: 17,
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            paragraphs: [
              "Verticality is ensured by the polarity of cellar and attic, the marks of which are so deep that, in a way, they open up two very different perspectives for a phenomenology of the imagination.",
              "Up near the roof all our thoughts are clear. In the attic it is a pleasure to see the bare rafters of the strong framework.",
            ],
          },
        ],
      },
      {
        id: "poetics-ch-04",
        title: "IV. Corners",
        order: 3,
        startPage: 136,
        endPage: 147,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 142,
            cfi: "epubcfi(/6/8!/4/2/1:0)",
            paragraphs: [
              "Every corner in a house, every angle in a room, every inch of secluded space in which we like to hide, or withdraw into ourselves, is a symbol of solitude for the imagination.",
              "A corner is a haven that ensures us one of the things we prize most highly: immobility. It is the sure place, the place next to my immobility.",
            ],
          },
          {
            pageNumber: 143,
            cfi: "epubcfi(/6/8!/4/4/1:0)",
            paragraphs: [
              "First of all, a corner is a negation of the universe. In one's corner one does not talk to oneself; silence settles around the geometry of two converging walls.",
              "Consciousness of being at peace in one's corner produces a sense of immobility, and this, in turn, radiates immobility across the quiet room.",
            ],
          },
        ],
      },
      {
        id: "poetics-ch-08",
        title: "VIII. Intimate Immensity",
        order: 4,
        startPage: 183,
        endPage: 210,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 183,
            cfi: "epubcfi(/6/12!/4/2/1:0)",
            paragraphs: [
              "Immensity is within ourselves. It is attached to a sort of expansion of being that life curbs and caution arrests, but which starts again when we are alone.",
              "As soon as we become motionless, we are elsewhere; we are dreaming in a world that is immense.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "book-architecture-of-happiness",
    title: "The Architecture of Happiness",
    author: "Alain de Botton",
    category: "Architecture",
    coverTone: "slate",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-philosophy"],
    totalPages: 240,
    currentPage: 84,
    progressPercent: 35,
    currentChapterId: "arch-ch-02",
    currentCfi: "epubcfi(/6/4!/4/6/1:0)",
    resumeQuote:
      "Belief in the significance of architecture is premised on the notion that we are, for better or for worse, different people in different places.",
    annotationCount: 0,
    addedAt: "2026-11-18T14:00:00.000Z",
    lastOpenedAt: "2026-12-09T18:15:00.000Z",
    chapters: [
      {
        id: "arch-ch-01",
        title: "I. The Significance of Architecture",
        order: 1,
        startPage: 1,
        endPage: 45,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "Our sensitivity to our surroundings may be traced back to a troubling feature of human psychology: we harbour within us many different selves, not all of which feel equally like 'us'.",
            ],
          },
        ],
      },
      {
        id: "arch-ch-02",
        title: "II. In What Style Shall We Build?",
        order: 2,
        startPage: 46,
        endPage: 112,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 84,
            cfi: "epubcfi(/6/4!/4/6/1:0)",
            paragraphs: [
              "Belief in the significance of architecture is premised on the notion that we are, for better or for worse, different people in different places.",
              "Rooms quietly invite particular moods of thought, patience, and attention.",
            ],
          },
          {
            pageNumber: 85,
            cfi: "epubcfi(/6/4!/4/8/1:0)",
            paragraphs: [
              "A well-proportioned room does not demand notice; it steadies the mind without raising its voice.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "book-in-praise-of-shadows",
    title: "In Praise of Shadows",
    author: "Jun'ichiro Tanizaki",
    category: "Essays",
    coverTone: "ochre",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-essays"],
    totalPages: 56,
    currentPage: 22,
    progressPercent: 39,
    currentChapterId: "shadows-ch-01",
    currentCfi: "epubcfi(/6/2!/4/10/1:0)",
    resumeQuote:
      "We find beauty not in the thing itself, but in the patterns of shadows, the light and the darkness, that one thing against another creates.",
    annotationCount: 0,
    addedAt: "2026-11-22T09:00:00.000Z",
    lastOpenedAt: "2026-12-08T21:00:00.000Z",
    chapters: [
      {
        id: "shadows-ch-01",
        title: "I. Light, Paper, and Lacquer",
        order: 1,
        startPage: 1,
        endPage: 56,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 22,
            cfi: "epubcfi(/6/2!/4/10/1:0)",
            paragraphs: [
              "We find beauty not in the thing itself, but in the patterns of shadows, the light and the darkness, that one thing against another creates.",
              "A room wrapped in soft paper daylight preserves stillness across the afternoon.",
            ],
          },
          {
            pageNumber: 23,
            cfi: "epubcfi(/6/2!/4/12/1:0)",
            paragraphs: [
              "Were it not for shadows, there would be no beauty in stillness or patina.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "book-invisible-cities",
    title: "Invisible Cities",
    author: "Italo Calvino",
    category: "Fiction",
    coverTone: "terracotta",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-fiction"],
    totalPages: 165,
    currentPage: 165,
    progressPercent: 100,
    currentChapterId: "cities-ch-09",
    currentCfi: "epubcfi(/6/18!/4/14/1:0)",
    resumeQuote:
      "Seek and learn to recognize who and what, in the midst of the inferno, are not inferno, then make them endure, give them space.",
    annotationCount: 0,
    addedAt: "2026-11-10T16:45:00.000Z",
    lastOpenedAt: "2026-12-05T14:20:00.000Z",
    chapters: [
      {
        id: "cities-ch-01",
        title: "Chapter 1 · Cities & Memory",
        order: 1,
        startPage: 5,
        endPage: 24,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 5,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "Leaving there and proceeding for three days toward the east, you reach Diomira, a city with sixty silver domes and bronze statues of all the gods.",
            ],
          },
        ],
      },
      {
        id: "cities-ch-09",
        title: "Chapter 9 · The Atlas",
        order: 2,
        startPage: 145,
        endPage: 165,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 164,
            cfi: "epubcfi(/6/18!/4/12/1:0)",
            paragraphs: [
              "The Great Khan's atlas contains also the maps of the promised lands visited in thought but not yet discovered or founded.",
            ],
          },
          {
            pageNumber: 165,
            cfi: "epubcfi(/6/18!/4/14/1:0)",
            paragraphs: [
              "Seek and learn to recognize who and what, in the midst of the inferno, are not inferno, then make them endure, give them space.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "book-letters-to-a-young-poet",
    title: "Letters to a Young Poet",
    author: "Rainer Maria Rilke",
    category: "Essays",
    coverTone: "plum",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-essays", "col-fiction"],
    totalPages: 96,
    currentPage: 1,
    progressPercent: 0,
    currentChapterId: "rilke-ch-01",
    currentCfi: null,
    annotationCount: 0,
    addedAt: "2026-12-09T12:00:00.000Z",
    lastOpenedAt: null,
    chapters: [
      {
        id: "rilke-ch-01",
        title: "Letter I · Paris, February 17, 1903",
        order: 1,
        startPage: 1,
        endPage: 14,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "You ask whether your verses are any good. You ask me. You have asked others before this. You send them to magazines.",
              "Go into yourself. Find out the reason that commands you to write; see whether it has spread its roots into the very depths of your heart.",
            ],
          },
          {
            pageNumber: 2,
            cfi: "epubcfi(/6/2!/4/4/1:0)",
            paragraphs: [
              "A work of art is good if it has arisen out of necessity. That is the only way one can judge it.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "book-on-photography",
    title: "On Photography",
    author: "Susan Sontag",
    category: "Criticism",
    coverTone: "pine",
    epubSha256: null,
    coverSha256: null,
    coverExt: null,
    collectionIds: ["col-essays"],
    totalPages: 207,
    currentPage: 1,
    progressPercent: 0,
    currentChapterId: "photo-ch-01",
    currentCfi: null,
    annotationCount: 0,
    addedAt: "2026-12-08T10:00:00.000Z",
    lastOpenedAt: null,
    chapters: [
      {
        id: "photo-ch-01",
        title: "In Plato's Cave",
        order: 1,
        startPage: 3,
        endPage: 26,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 3,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: [
              "Humankind lingers unregenerately in Plato's cave, still reveling, its age-old habit, in mere images of the truth.",
            ],
          },
        ],
      },
    ],
  },
  ROMAN_EMPEROR_BOOK,
];

export const SEED_HIGHLIGHTS: readonly Highlight[] = [
  {
    id: "hl-poetics-1",
    type: "highlight",
    bookId: "book-poetics-of-space",
    color: "botanical-sage",
    anchor: {
      cfi: "epubcfi(/6/8!/4/2,/1:0,/1:177)",
      chapterId: "poetics-ch-04",
      pageNumber: 142,
      textOffset: 0,
      quote:
        "Every corner in a house, every angle in a room, every inch of secluded space in which we like to hide, or withdraw into ourselves, is a symbol of solitude for the imagination.",
    },
    createdAt: "2026-12-09T19:10:00.000Z",
    updatedAt: "2026-12-09T19:10:00.000Z",
  },
  {
    id: "hl-poetics-2",
    type: "highlight",
    bookId: "book-poetics-of-space",
    color: "cerulean",
    anchor: {
      cfi: "epubcfi(/6/8!/4/4,/1:0,/1:138)",
      chapterId: "poetics-ch-04",
      pageNumber: 143,
      textOffset: 0,
      quote:
        "First of all, a corner is a negation of the universe. In one's corner one does not talk to oneself; silence settles around the geometry of two converging walls.",
    },
    createdAt: "2026-12-09T19:18:00.000Z",
    updatedAt: "2026-12-09T19:18:00.000Z",
  },
  {
    id: "hl-poetics-3",
    type: "highlight",
    bookId: "book-poetics-of-space",
    color: "iris-plum",
    anchor: {
      cfi: "epubcfi(/6/2!/4/2,/1:55,/1:157)",
      chapterId: "poetics-ch-01",
      pageNumber: 3,
      textOffset: 55,
      quote:
        "the house shelters daydreaming, the house protects the dreamer, the house allows one to dream in peace.",
    },
    createdAt: "2026-12-07T16:05:00.000Z",
    updatedAt: "2026-12-07T16:05:00.000Z",
  },
];

export const SEED_NOTES: readonly Note[] = [
  {
    id: "note-poetics-1",
    type: "note",
    bookId: "book-poetics-of-space",
    highlightId: "hl-poetics-1",
    body: "Bachelard links architectural enclosure directly with mental quietude.",
    createdAt: "2026-12-09T19:12:00.000Z",
    updatedAt: "2026-12-09T19:12:00.000Z",
  },
];

export const SEED_BOOKMARKS: readonly Bookmark[] = [
  {
    id: "bm-poetics-1",
    type: "bookmark",
    bookId: "book-poetics-of-space",
    anchor: {
      cfi: "epubcfi(/6/8!/4/2/1:0)",
      chapterId: "poetics-ch-04",
      pageNumber: 142,
    },
    label: "IV. Corners · p. 142",
    createdAt: "2026-12-10T09:30:00.000Z",
  },
];
