import { z } from "zod";
import type { EpubCfi } from "./library.js";

export const SPOKEN_PLACE_RESUME_CAPTION = "Play resumes from your last spoken sentence.";
export const SPOKEN_PLACE_UNRESOLVED_NOTICE =
  "Couldn’t find the last spoken sentence. Continuing from the current page.";

export const SpokenPlaceCfiSchema = z
  .string()
  .regex(/^epubcfi\(.+\)$/, "Must be a valid epubcfi(...) expression");

export const SpokenPlaceSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    cfi: SpokenPlaceCfiSchema,
    quote: z.string().min(1),
    sectionIndex: z.number().int().nonnegative(),
  })
  .strict()
  .refine((value) => value.id === value.bookId, {
    message: "Spoken Place id must equal bookId",
    path: ["id"],
  });
export type SpokenPlace = z.infer<typeof SpokenPlaceSchema> & { cfi: EpubCfi };

export const SaveSpokenPlaceInputSchema = z
  .object({
    cfi: SpokenPlaceCfiSchema,
    quote: z.string().min(1),
    sectionIndex: z.number().int().nonnegative(),
  })
  .strict();
export type SaveSpokenPlaceInput = z.infer<typeof SaveSpokenPlaceInputSchema> & {
  cfi: EpubCfi;
};
