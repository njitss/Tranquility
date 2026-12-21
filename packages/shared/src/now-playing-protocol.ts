import { z } from "zod";

export const NOW_PLAYING_PROTOCOL_VERSION = 1 as const;
export const READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE = "Tranquility Read-Aloud";
export const READ_ALOUD_NOW_PLAYING_ARTIST = "Tranquility";

const protocolVersion = z.literal(NOW_PLAYING_PROTOCOL_VERSION);

export const ReadAloudNowPlayingStateSchema = z.enum(["playing", "paused"]);
export type ReadAloudNowPlayingState = z.infer<typeof ReadAloudNowPlayingStateSchema>;

export const NowPlayingHelperUpdateCommandSchema = z.object({
  type: z.literal("update"),
  protocolVersion,
  state: ReadAloudNowPlayingStateSchema,
  title: z.string().min(1),
  artist: z.string().min(1),
  ownerBookId: z.string().nullable().optional(),
});
export type NowPlayingHelperUpdateCommand = z.infer<typeof NowPlayingHelperUpdateCommandSchema>;

export const NowPlayingHelperClearCommandSchema = z.object({
  type: z.literal("clear"),
  protocolVersion,
});
export type NowPlayingHelperClearCommand = z.infer<typeof NowPlayingHelperClearCommandSchema>;

export const NowPlayingHelperCommandSchema = z.discriminatedUnion("type", [
  NowPlayingHelperUpdateCommandSchema,
  NowPlayingHelperClearCommandSchema,
]);
export type NowPlayingHelperCommand = z.infer<typeof NowPlayingHelperCommandSchema>;

export const NowPlayingHelperReadyEventSchema = z.object({
  type: z.literal("ready"),
  protocolVersion,
  mode: z.literal("now-playing"),
});
export type NowPlayingHelperReadyEvent = z.infer<typeof NowPlayingHelperReadyEventSchema>;

export const NowPlayingHelperRemoteCommandSchema = z.enum([
  "play",
  "pause",
  "toggle",
  "next",
  "previous",
  "stop",
]);
export type NowPlayingHelperRemoteCommand = z.infer<typeof NowPlayingHelperRemoteCommandSchema>;

export const NowPlayingHelperRemoteCommandEventSchema = z.object({
  type: z.literal("remote-command"),
  protocolVersion,
  command: NowPlayingHelperRemoteCommandSchema,
});
export type NowPlayingHelperRemoteCommandEvent = z.infer<
  typeof NowPlayingHelperRemoteCommandEventSchema
>;

export const NowPlayingHelperErrorEventSchema = z.object({
  type: z.literal("error"),
  protocolVersion,
  code: z.enum(["bad-request"]),
});
export type NowPlayingHelperErrorEvent = z.infer<typeof NowPlayingHelperErrorEventSchema>;

export const NowPlayingHelperEventSchema = z.discriminatedUnion("type", [
  NowPlayingHelperReadyEventSchema,
  NowPlayingHelperRemoteCommandEventSchema,
  NowPlayingHelperErrorEventSchema,
]);
export type NowPlayingHelperEvent = z.infer<typeof NowPlayingHelperEventSchema>;
